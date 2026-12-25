import { keygen, pack, publicKey, publish, signFile, test, verifyFile } from './commands';

/** `ew-module <command>`: make, test, pack, sign, check and publish modules (ADR 0030). */
const USAGE = `ew-module <command>

  keygen [dir]                         make a publisher key pair (default ./.keys)
  public-key <publisher.key>           print the public key to register
  test [dir]                           run the module's tests
  pack [dir] [--out <dir>]             pack the module into dist/<key>-<version>.ewpkg
  sign <file> --key <publisher.key>    sign a packed module
  verify <file> [--publisher-key <pub>] [--registry-key <pub>]
                                       check the digest and signatures
  publish <file> --registry <url>      upload it for review (token in EW_PUBLISH_TOKEN)
`;

function option(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

async function main(argv: string[]): Promise<number> {
  const [command, ...args] = argv;
  const first = args.find((a, i) => !a.startsWith('--') && (i === 0 || !args[i - 1]?.startsWith('--')));
  const print = (lines: string[]) => {
    for (const l of lines) process.stdout.write(`${l}\n`);
  };
  switch (command) {
    case 'keygen':
      print(keygen(first ?? '.keys'));
      return 0;
    case 'public-key':
      if (first === undefined) throw new Error('Give the private key file');
      print(publicKey(first));
      return 0;
    case 'test':
      return test(first ?? '.');
    case 'pack':
      print((await pack(first ?? '.', option(args, '--out'))).lines);
      return 0;
    case 'sign': {
      const key = option(args, '--key');
      if (first === undefined || key === undefined) throw new Error('Give the package file and --key <publisher.key>');
      print(signFile(first, key));
      return 0;
    }
    case 'verify': {
      if (first === undefined) throw new Error('Give the package file');
      const publisherKey = option(args, '--publisher-key');
      const registryKey = option(args, '--registry-key');
      const r = verifyFile(first, {
        ...(publisherKey !== undefined ? { publisher: publisherKey } : {}),
        ...(registryKey !== undefined ? { registry: registryKey } : {}),
      });
      print(r.lines);
      return r.ok ? 0 : 1;
    }
    case 'publish': {
      const registry = option(args, '--registry');
      const token = process.env['EW_PUBLISH_TOKEN'];
      if (first === undefined || registry === undefined) throw new Error('Give the package file and --registry <url>');
      if (token === undefined || token === '') throw new Error('Set EW_PUBLISH_TOKEN to your publishing token');
      print(await publish(first, registry, token));
      return 0;
    }
    default:
      process.stdout.write(USAGE);
      return command === undefined || command === 'help' || command === '--help' ? 0 : 1;
  }
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (e: unknown) => {
    process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`);
    process.exitCode = 1;
  },
);
