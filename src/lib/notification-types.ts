export const notificationEvents = [
  ['session.connection_lost', 'Session connection lost'],
  ['session.completed', 'Session completed a turn'],
  ['task.created', 'Task created'],
  ['task.renamed', 'Task renamed'],
  ['task.updated', 'Task details updated'],
  ['task.moved', 'Task moved'],
] as const;

export type NotificationEvent = (typeof notificationEvents)[number][0];
export type NotificationSettings = { configured: boolean; subscriptions: NotificationEvent[] };
