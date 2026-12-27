# Linear Issues

Browse Linear issues inside Pi Roam, pick one, create a git branch for it in a project, and start a session ready to work.

## Develop

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test
npm run test:page
```

`npm run test:page` runs the view in a page of a real browser: it needs Chrome or Chromium (`CHROMIUM_BIN` names one it
doesn't find by itself).
