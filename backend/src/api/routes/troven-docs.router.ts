// Original Troven documentation. Swagger assets are served locally, without a CDN.
import { apiCatalog, openapi } from '../../troven/openapi';
import { Router } from 'express';
import swaggerUi from 'swagger-ui-express';

export function buildTrovenDocsRouter() {
  const router = Router();
  router.get('/openapi.json', (_req, res) => res.json(openapi));
  router.get('/catalog.json', (_req, res) => res.json(apiCatalog));
  router.use(swaggerUi.serve);
  router.get(
    '/',
    swaggerUi.setup(openapi, {
      customSiteTitle: 'Troven WPP · API',
      swaggerOptions: { persistAuthorization: false, displayRequestDuration: true },
      customCss:
        '.swagger-ui .topbar{display:none}body{background:#f7f5f1}.swagger-ui .info .title{color:#2b35f0}.swagger-ui .btn.authorize{border-color:#2b35f0;color:#2b35f0}',
    }),
  );
  return router;
}
