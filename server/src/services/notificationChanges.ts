import { EventEmitter } from "node:events";

// Signals contain no records. Subscribers reload using their authenticated portal endpoints.
export const notificationChanges = new EventEmitter();
notificationChanges.setMaxListeners(0);
