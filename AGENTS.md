# For agents

## Check your changes

This is a personal project. Keep checking small.

1. Run `npm run check`.
2. Load the change in the owner's running Pi and look at it. Do not start a Pi Roam server of your own.
   - **A new plugin:** install its folder once as a plugin source (`pi__control__plugins__install`), then apply after each
     edit (`pi__control__plugins__apply`).
   - **A plugin that is installed from GitHub already:** after the merge, update its source
     (`pi__control__plugins__update`).
   - Then read `pi__control__plugins__errors`, and try the feature once as a person would.
3. Say what you looked at, and what you did not.

Never load a second copy of a plugin under the same name: Pi Roam then refuses both.

## Tests

- Write one only for a rule that is easy to get wrong, as a plain function that needs no server, browser or network.
- Do not write a test that starts Pi Roam, a browser or a system of its own, and no helpers for one.
- Use no fixed sleep, and depend on no other test and on no checkout beside this repository.
- Run only the files your change touches: `npm test` runs all of them.
