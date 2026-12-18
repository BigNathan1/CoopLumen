
import { Router, Request, Response } from 'express';

export const docsRouter: Router = Router();

const OPENAPI_SPEC_URL =
  'https://raw.githubusercontent.com/BigNathan1/CoopLumen/main/docs/openapi.yaml';

docsRouter.get('/', (_req: Request, res: Response): void => {
  res
    .status(200)
    .type('html')
    .send(`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>CoopLumen API Documentation</title>
    <style>
      body {
        max-width: 760px;
        margin: 4rem auto;
        padding: 0 1.25rem;
        font-family: system-ui, sans-serif;
        line-height: 1.6;
        color: #172033;
      }
      a {
        color: #2457c5;
      }
      code {
        padding: 0.15rem 0.35rem;
        background: #f1f3f7;
        border-radius: 4px;
      }
    </style>
  </head>
  <body>
    <main>
      <h1>CoopLumen API Documentation</h1>
      <p>
        The CoopLumen API is documented using the OpenAPI 3.0 specification.
      </p>
      <p>
        <a href="${OPENAPI_SPEC_URL}">
          View or download the OpenAPI specification
        </a>
      </p>
      <p>
        The API uses the <code>/api/v1</code> version prefix for resource
        endpoints. The health endpoint is available at <code>/health</code>.
      </p>
    </main>
  </body>
</html>`);
});
