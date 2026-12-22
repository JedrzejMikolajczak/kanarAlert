import { buildApp } from './app';

const port = Number(process.env.PORT ?? 3000);
const app = buildApp();

app.listen({ host: '0.0.0.0', port }).catch((err: unknown) => {
  app.log.error(err);
  process.exit(1);
});
