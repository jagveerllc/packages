/** The card's own words. Read when it is created, once the language is known. */
export const channelWords = () => ({
  loadFailed: $localize`Could not load where this is posted.`,

  format: $localize`Where to post`,
  slack: 'Slack',
  teams: 'Microsoft Teams',
  signed: $localize`My own server`,
  address: $localize`Webhook address`,
  slackHelp: $localize`In Slack, add an incoming webhook for the channel and paste its address. Other chats that take Slack’s webhooks work too.`,
  teamsHelp: $localize`In Teams, open Workflows, choose the template that posts to a channel when a webhook request is received, and paste its address.`,
  signedHelp: $localize`Each event is sent as JSON and signed the way standardwebhooks.com describes. You get the secret once this is connected.`,
  saved: (hint: string) =>
    $localize`Posting to ${hint}:address:. Enter an address only to replace it.`,

  events: $localize`What to post`,
  enabled: $localize`Post here`,
  connect: $localize`Connect`,
  save: $localize`Save changes`,
  connected: $localize`Connected. Send a test to see it arrive.`,
  changed: $localize`Saved.`,

  test: $localize`Send a test`,
  testWorked: $localize`The test went through.`,

  secret: $localize`Signing secret`,
  secretHint: $localize`Your server checks each request with it.`,
  secretLost: $localize`The secret can’t be read any more. Make a new one.`,
  renew: $localize`Make a new secret`,
  renewTitle: $localize`Make a new secret?`,
  renewMessage: $localize`The one there is stops working at once. Give the new one to your server.`,
  renewed: $localize`There is a new secret. The old one no longer works.`,

  lastPosted: $localize`Last post`,
  neverPosted: $localize`Nothing has been posted yet.`,
  failed: $localize`The last post failed`,

  remove: $localize`Disconnect`,
  removeTitle: $localize`Disconnect this?`,
  removeMessage: $localize`Nothing more is posted there, not even what is still waiting.`,
  removed: $localize`Disconnected.`,
});
