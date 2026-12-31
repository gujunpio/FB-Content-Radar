import { CapturedPostSchema, SessionStateSchema } from '@group-trend-radar/shared';
import { z } from 'zod';
import { CollectorConfigSchema } from './collector/config.js';

export const FeedScanPayloadSchema = z.object({
  groupKey: z.string().min(1),
  groupUrl: z.url(),
  groupName: z.string().nullable(),
  sessionState: SessionStateSchema,
  stopReason: z.string().nullable(),
  totalArticlesSeen: z.number().int().nonnegative(),
  unidentifiedArticlesCount: z.number().int().nonnegative(),
  capturedPosts: z.array(CapturedPostSchema),
  scannedAt: z.iso.datetime({ offset: true }),
});
export type FeedScanPayload = z.infer<typeof FeedScanPayloadSchema>;

export const AutoScanCommandSchema = z.object({
  type: z.literal('AUTO_SCAN_GROUP'),
  scanId: z.uuid(),
  groupId: z.string().min(1),
  maxPosts: z.number().int().min(1).max(500),
  maxDurationSeconds: z.number().int().min(10).max(600),
  maxPostAgeDays: z.number().int().min(1).max(30).default(30),
  scrollPauseMinSeconds: z.number().int().min(1).max(20),
  scrollPauseMaxSeconds: z.number().int().min(1).max(30),
  seenPostIds: z.array(z.string()),
});
export type AutoScanCommand = z.infer<typeof AutoScanCommandSchema>;

export const ExtensionMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('RECORD_FEED_SCAN'),
    payload: FeedScanPayloadSchema,
  }),
  z.object({
    type: z.literal('GET_STATE'),
  }),
  z.object({
    type: z.literal('SET_ASSIST_ENABLED'),
    enabled: z.boolean(),
  }),
  z.object({
    type: z.literal('SAVE_COLLECTOR_CONFIG'),
    config: CollectorConfigSchema,
  }),
  z.object({
    type: z.literal('START_COLLECTOR'),
  }),
  z.object({
    type: z.literal('MANUAL_RESUME'),
  }),
  z.object({
    type: z.literal('MANUAL_STOP'),
  }),
  z.object({
    type: z.literal('TRIGGER_UPLOAD_NOW'),
  }),
  z.object({
    type: z.literal('CLEAR_DATA'),
  }),
  z.object({
    type: z.literal('SCAN_NOW'),
  }),
  z.object({
    type: z.literal('GET_TAB_CONTEXT'),
  }),
  z.object({
    type: z.literal('EXPORT_FIXTURE'),
  }),
  AutoScanCommandSchema,
]);
export type ExtensionMessage = z.infer<typeof ExtensionMessageSchema>;
