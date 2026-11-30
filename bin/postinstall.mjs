// postinstall hint: prints one line so an agent that just ran `npm install`
// learns the package ships an AI skill. Silent in CI and when explicitly
// disabled — never the only discovery channel (README and the `skill`
// command are the durable ones), just a cheap extra signal.
if (process.env.CI || process.env.CLEAR_ROUTER_NO_HINTS) {
  // silent
} else {
  console.log(
    '[clear-safe-router] AI skill: node_modules/clear-safe-router/skills/getting-started/SKILL.md (or run `npx clear-safe-router skill install`)',
  );
}
