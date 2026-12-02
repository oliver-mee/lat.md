import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { expect, it, vi } from 'vitest';
import { checkMd } from '@lat.md/core/cli/check';
import { scanCodeRefs } from '@lat.md/core/code-refs';
import { parseSourceSymbols } from '@lat.md/core/source-parser';
import { getViewSource } from '../src/view/repository.js';

const source = `module Billing
  class Gateway
    DEFAULT = 1
    def ready?; true; end
    def self.ready?; false; end
    class << self
      def []=(key, value); end
    end
    private def save!; end
    class << other
      def hidden; end
    end
  end
end
class Billing::Other; end
def greet = 'hi'
RSpec.describe Billing do
  it 'checks behavior' do
  end
end
`;

// @lat: [[tests/ruby-source-parser#Ruby Source Links#Extracts Ruby declarations]]
it('extracts Ruby declarations without leaking methods from unrelated scopes', async () => {
  const symbols = await parseSourceSymbols('gateway.rb', source);
  expect(
    symbols.map(({ parent, name }) => (parent ? `${parent}#${name}` : name)),
  ).toEqual([
    'Billing',
    'Billing::Gateway',
    'Billing::Gateway#DEFAULT',
    'Billing::Gateway#ready?',
    'Billing::Gateway#self.ready?',
    'Billing::Gateway#self.[]=',
    'Billing::Gateway#save!',
    'Billing::Other',
    'greet',
  ]);
  expect(symbols[2]).toMatchObject({ kind: 'const', startLine: 3, endLine: 3 });
  expect(symbols[4]).toMatchObject({
    kind: 'method',
    startLine: 5,
    endLine: 5,
    signature: 'def self.ready?; false; end',
  });
});

// @lat: [[tests/ruby-source-parser#Ruby Source Links#Validates links and test backlinks]]
it('navigates Ruby links and discovers RSpec backlinks through the normal tools', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lat-ruby-'));
  try {
    const latDir = join(root, 'lat.md');
    await mkdir(latDir);
    await mkdir(join(root, 'spec'));
    await writeFile(join(root, 'gateway.rb'), source);
    await writeFile(
      join(root, 'spec/gateway_spec.rb'),
      '# @' + 'lat: [[docs#Ruby]]\nRSpec.describe Billing do\nend\n',
    );
    const docs = join(latDir, 'docs.md');
    await writeFile(
      docs,
      '---\nlat:\n  require-code-mention: true\n---\n# Ruby\n\nSee [[gateway.rb#Billing::Gateway#ready?]], [[gateway.rb#Billing::Gateway#self.ready?]], and [[gateway.rb#Billing::Gateway#self.[]=]].\n',
    );
    for (const disableRg of [undefined, '1']) {
      vi.stubEnv('_LAT_DISABLE_RG', disableRg);
      expect((await checkMd(latDir)).errors).toEqual([]);
      expect((await scanCodeRefs(root)).refs).toEqual([
        { file: 'spec/gateway_spec.rb', target: 'docs#Ruby', line: 1 },
      ]);
    }
    const core = join(process.cwd(), 'packages/core/dist/cli/index.js');
    for (const [command, output] of [
      ['section', 'def ready?'],
      ['refs', 'spec/gateway_spec.rb'],
    ]) {
      const result = spawnSync(process.execPath, [core, command, 'docs#Ruby'], {
        cwd: root,
        encoding: 'utf8',
      });
      expect(result.status, result.stdout + result.stderr).toBe(0);
      expect(result.stdout).toContain(output);
    }
    const view = await getViewSource(
      latDir,
      root,
      'gateway.rb',
      'Billing::Gateway#self.ready?',
    );
    expect(view.focus).toMatchObject({
      startLine: 5,
      endLine: 5,
      signature: 'def self.ready?; false; end',
    });
    await writeFile(
      docs,
      '# Ruby\n\nSee [[gateway.rb#Billing::Gateway#missing]].\n',
    );
    const { errors } = await checkMd(latDir);
    expect(errors).toHaveLength(1);
    expect(errors[0].message).toContain('missing');
  } finally {
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  }
});
