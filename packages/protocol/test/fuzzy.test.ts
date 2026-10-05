// fuzzyMatch (settings-screen_20261005): the Ctrl+K quick switcher's
// matcher — case-insensitive subsequence with a simple score where
// contiguous beats gapped and earlier beats later; ties stay stable.
// Framework-free; node-tested.
import { fuzzyMatch, fuzzyFilter } from '../src/index';

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

function main(): number {
  console.log('subsequence matching:');
  check(fuzzyMatch('gen', 'general') !== null, 'gen matches general');
  check(fuzzyMatch('GRL', 'general') !== null, 'case-insensitive both ways');
  check(fuzzyMatch('xyz', 'general') === null, 'non-subsequence is null');
  check(fuzzyMatch('generalx', 'general') === null, 'query longer than target is null');
  check(fuzzyMatch('', 'general') !== null, 'empty query matches everything');
  check(fuzzyMatch('l', 'lounge') !== null, 'single char matches');

  console.log('scoring — contiguous beats gapped:');
  const contiguous = fuzzyMatch('abc', 'abc')!;
  const gapped = fuzzyMatch('abc', 'axbxc')!;
  check(contiguous > gapped, `contiguous ${contiguous} > gapped ${gapped}`);

  console.log('scoring — earlier beats later:');
  const earlier = fuzzyMatch('or', 'order')!;
  const later = fuzzyMatch('or', 'tutor')!;
  check(earlier > later, `earlier ${earlier} > later ${later}`);

  console.log('fuzzyFilter keeps ordering and is stable on ties:');
  const channels = ['lobby', 'general', 'lounge', 'local'];
  check(
    JSON.stringify(fuzzyFilter('lo', channels)) === JSON.stringify(['lounge', 'lobby', 'local']),
    'best matches first (lounge edges out on the earlier bonus; lobby/local tie keeps input order)',
  );
  check(
    JSON.stringify(fuzzyFilter('', channels)) === JSON.stringify(channels),
    'empty query keeps input order',
  );
  check(JSON.stringify(fuzzyFilter('zz', channels)) === JSON.stringify([]), 'no match filters out');
  check(
    JSON.stringify(fuzzyFilter('GEN', channels)) === JSON.stringify(['general']),
    'case-insensitive filter',
  );

  console.log(failures === 0 ? 'FUZZY GREEN' : `${failures} FAILURES`);
  return failures;
}

declare const process: { exit(code?: number): never };
process.exit(main());
