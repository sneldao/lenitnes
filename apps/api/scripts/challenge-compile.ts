// In-window (Agentic Markets): compile SignalChallengeMarket with pinned solc.
import fs from 'node:fs';
import path from 'node:path';
import solc from 'solc';

const CONTRACT = 'SignalChallengeMarket.sol';
const srcPath = path.resolve(import.meta.dirname, '../contracts', CONTRACT);
const outDir = path.resolve(import.meta.dirname, '../contracts/build');

const source = fs.readFileSync(srcPath, 'utf8');
const input = {
  language: 'Solidity',
  sources: { [CONTRACT]: { content: source } },
  settings: {
    evmVersion: 'cancun',
    outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } },
  },
};
const output = JSON.parse(solc.compile(JSON.stringify(input)));
const errors = (output.errors ?? []).filter((e: { severity: string }) => e.severity === 'error');
if (errors.length > 0) {
  for (const e of errors) console.error(e.formattedMessage);
  process.exit(1);
}
const compiled = output.contracts[CONTRACT]['SignalChallengeMarket'];
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(
  path.join(outDir, 'SignalChallengeMarket.json'),
  JSON.stringify({ abi: compiled.abi, bytecode: compiled.evm.bytecode.object }, null, 2),
);
console.log(
  `compiled ${CONTRACT}: ${compiled.evm.bytecode.object.length / 2} bytes -> contracts/build/`,
);
