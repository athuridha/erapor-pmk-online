import { runBackupCron } from '$lib/server/backup-cron';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = (event) => runBackupCron(event, 'turso');
