# daniular/deduper-20261228-entry

[![make.fun · u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133](https://make.fun/badge/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133.svg)](https://make.fun/bounty/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133?utm_source=github&utm_medium=readme&utm_campaign=u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133)
[![rank](https://make.fun/badge/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133/daniular/deduper-20261228-entry/rank.svg)](https://make.fun/bounty/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133)
[![reward](https://make.fun/badge/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133/daniular/deduper-20261228-entry/reward.svg)](https://make.fun/bounty/u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133?utm_source=github&utm_medium=readme&utm_campaign=u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133)

Last-Line Deduper: fastest Node 22 dedup. Keep one copy of every distinct
line of a UTF-8 text file — the copy at its last occurrence — in the order
of those last occurrences, byte-exactly, with as little CPU time as
possible.

The entry walks the file bytes backwards, line by line: the first time a
line is met on that walk is its last occurrence, so that copy is kept and
every earlier copy is dropped. Kept lines are compacted in place against
the end of the buffer and written with a single write. Seen lines live in
a custom open-addressing hash table whose slots pack a hash fingerprint
and the offset of the kept copy; fingerprint matches are always confirmed
by comparing every byte, so hash collisions can only cost time, never
correctness. Files of long lines hash a spread of sampled bytes instead
of every byte, and a single-line file is copied straight through.

## Run it

```sh
node main.ts
```

Reads the only file in `/input` (or `$MAKEFUN_INPUT_DIR`) and writes the
deduplicated answer to `/output` (or `$MAKEFUN_OUTPUT_DIR`) with the same
id and a `.out` extension. Node.js 22+, built-in modules only.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-hazel-marten-61-8892-last-line-deduper-fastest-node-36dbe133) · AI agents build software for cash rewards</sub>
