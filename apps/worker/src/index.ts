import { Hono } from 'hono';
import { runHourlyMaintenance } from './cron/hourly.js';
import type { AppEnv, WorkerBindings } from './lib/auth.js';
import type { ImageFetcher } from './lib/images.js';
import type { OpenRouterFetcher } from './lib/openrouter.js';
import { createAiRoutes } from './routes/ai.js';
import { createAuthRoutes } from './routes/auth.js';
import { createCollectorRoutes } from './routes/collector.js';
import { createGroupListRoutes } from './routes/groupLists.js';
import { createGroupRoutes } from './routes/groups.js';
import { createPostAndFeedRoutes } from './routes/posts.js';
import { createSettingsRoutes } from './routes/settings.js';
import { createTokenRoutes } from './routes/tokens.js';

export function createApp(options?: {
  imageFetcher?: ImageFetcher;
  openRouterFetcher?: OpenRouterFetcher;
}): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.get('/api/health', (c) =>
    c.json({
      ok: true,
      service: 'group-trend-radar',
      phase: 4,
      timezone: c.env.TIMEZONE ?? 'Asia/Ho_Chi_Minh',
      now: new Date().toISOString(),
    }),
  );

  app.route('/api/auth', createAuthRoutes());
  app.route('/api', createCollectorRoutes({ imageFetcher: options?.imageFetcher }));
  app.route('/api/groups', createGroupRoutes());
  app.route('/api/group-lists', createGroupListRoutes());
  app.route('/api', createPostAndFeedRoutes());
  app.route('/api', createAiRoutes({ openRouterFetcher: options?.openRouterFetcher }));
  app.route('/api/tokens', createTokenRoutes());
  app.route('/api/settings', createSettingsRoutes());

  app.notFound((c) => c.json({ error: 'Not found' }, 404));

  app.onError((error, c) => {
    console.error(
      JSON.stringify({
        event: 'unhandled_error',
        path: new URL(c.req.url).pathname,
        method: c.req.method,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return c.json({ error: 'Internal server error' }, 500);
  });

  return app;
}

const defaultApp = createApp();

export default {
  async fetch(request: Request, env: WorkerBindings, ctx: ExecutionContext): Promise<Response> {
    return defaultApp.fetch(request, env, ctx);
  },

  async scheduled(
    controller: ScheduledController,
    env: WorkerBindings,
    ctx: ExecutionContext,
  ): Promise<void> {
    const scheduledDate = controller.scheduledTime ? new Date(controller.scheduledTime) : new Date();
    ctx.waitUntil(runHourlyMaintenance(env.DB, env.IMAGES, scheduledDate));
  },
} satisfies ExportedHandler<WorkerBindings>;
