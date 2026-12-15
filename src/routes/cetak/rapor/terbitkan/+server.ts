import type { RequestHandler } from './$types';
import { finalizeReport } from '../finalize.server';
export const POST: RequestHandler = (event) => finalizeReport(event, true);
