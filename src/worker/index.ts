import { createApp } from './app';
import { createServices, type AppEnv } from './services';

export { RunExecutor } from './executor';

const app = createApp((env) => createServices(env));

export default {
  fetch(request, env, ctx) {
    return app.fetch(request, env, ctx);
  },
} satisfies ExportedHandler<AppEnv>;
