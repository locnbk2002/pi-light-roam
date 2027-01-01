# For agents

## Tests

Most test files here start real Pi Roam servers, so they are slow, and a test that depends on speed fails now and then.

**Run less**

- While you work, run only the test files your change touches: `npm test -- <part of the path>`. Run the full suite once, before the
  pull request, and again only when something it covers changed.
- When a case fails now and then, first see whether it also fails without your change. Then repeat that one case with
  `--test-name-pattern`, at most 10 times, and not its whole file.

**Write tests that do not depend on speed**

- Wait for what should happen, with a time limit. Use no fixed sleep to give something time or to keep something busy.
- In a browser, wait until an element stands still before you press it, and check that the press took effect.
- Read a count or a list after the last event that changes it, and read all of it.
- Depend on no other test, on nothing it leaves behind, and on no checkout beside this repository.

**Write fewer tests**

- Test a rule as a plain function. Start a server or a browser only for what cannot be seen otherwise, and share one between
  cases.
- Add no case that proves the same as another one. Merge or remove duplicates you find, and say what still covers them.
- Never weaken a check, skip a case or raise a time limit only to make a run pass.
