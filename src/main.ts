import './ui/style.css';
import { App } from './app';

const app = new App();
if (import.meta.env.DEV || location.search === '?debug') Object.assign(window, { app });
app.start().catch((e: unknown) => {
  console.error(e);
  app.ui.fail(
    app.stage.renderer.getContext().isContextLost()
      ? 'The graphics card is not answering. Reload to try again.'
      : 'Something did not load. Check the connection and reload.',
  );
});
