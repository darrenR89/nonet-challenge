// Stops `npm run publish` unless it's meant: publishing sends the app to Reddit's review and,
// once approved, to every subreddit that installs it. Run it as
//   NONET_PUBLISH=yes npm run publish
if (process.env.NONET_PUBLISH !== 'yes') {
  console.error(
    'Publishing sends Nonet to Reddit for review and to every install.\n' +
      'If that is what you mean, run: NONET_PUBLISH=yes npm run publish\n' +
      'To test on the dev subreddit, use npm run upload instead.',
  )
  process.exit(1)
}
