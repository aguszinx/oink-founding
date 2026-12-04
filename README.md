# Oink Founding

Oink Founding es una plataforma de micromecenazgo sobre Cardano. Una persona publica un proyecto con su dirección receptora y otras personas le aportan desde su propia billetera con [GameChanger Wallet](https://gamechanger.finance/). El pago va directo de la billetera de quien aporta a la del proyecto: Oink nunca custodia fondos.

Esta versión es un MVP que funciona en **Cardano Preprod**, la red de prueba, con aportes fijos de 2 tADA.

## Cómo funciona

1. **Crear un proyecto.** El creador inicia sesión con Google y carga el nombre, la descripción, la meta en tADA y su dirección receptora de Preprod. Oink publica una página pública del proyecto. La meta y la dirección quedan fijas; el nombre y la descripción se pueden editar desde «Mis proyectos».
2. **Aportar.** Quien aporta abre la página, elige figurar con nombre o de forma anónima y toca «Aportar 2 tADA». Oink registra un intento con una referencia única (`oink:<32 hex>`) y abre GameChanger con un GCScript que paga 2 tADA a la dirección del proyecto y escribe la referencia en los metadatos de la transacción (etiqueta 674). La persona revisa y aprueba el pago en su billetera.
3. **Volver a Oink.** GameChanger devuelve el hash de la transacción a `/proyecto/<proyecto>/<intento>`. Oink lo guarda como «Enviado, en verificación». Un hash informado por el navegador no suma a ningún total hasta que se verifica en la red.
4. **Verificar en la red.** Una tarea programada consulta Preprod cada minuto. Comprueba que la transacción esté en un bloque, que tenga la salida de 2 tADA a la dirección del proyecto y que lleve la referencia del intento. Recién entonces el aporte pasa a «Confirmado» y suma al total.
5. **Recuperar pagos.** Si se pierde el retorno de la billetera, Oink busca la transacción por su referencia durante 24 horas. Después, cualquiera puede presentar el hash para verificarlo. Si una reorganización de la cadena retira una transacción, Oink revierte su acreditación.

Si la persona cancela el pago en GameChanger, no se envía ninguna transacción y no se acredita nada.

## Arquitectura

```mermaid
flowchart LR
  W[Web React en Netlify] --> F[Edge Functions de Supabase]
  W --> GC[GameChanger Wallet]
  GC --> NET[Cardano Preprod]
  F --> DB[(Postgres de Supabase)]
  F --> API[API compatible con Blockfrost]
  CRON[pg_cron] --> F
  API --> NET
```

| Parte | Ubicación | Qué hace |
|---|---|---|
| Web | `src/` | Aplicación React con Vite: inicio, crear proyecto, página pública, mis proyectos y edición. |
| Script de pago | `src/lib/gamechanger.js` | Arma el GCScript de 2 tADA, la URL de GameChanger y la dirección de retorno. |
| `project` | `supabase/functions/project` | Crear, listar, leer y editar proyectos; lista pública de aportes y totales. |
| `contribution` | `supabase/functions/contribution` | Crear intentos de aporte, registrar el hash devuelto por la billetera y recuperar aportes por hash. |
| `reconcile` | `supabase/functions/reconcile` | Tarea programada: busca intentos por referencia, verifica transacciones y vigila reorganizaciones. |
| `recovery-session`, `recover-edit` | `supabase/functions/` | Sesión anónima protegida con hCaptcha y recuperación de edición por firma CIP-8 (esta última sin uso en la interfaz por ahora). |
| Lógica compartida | `supabase/functions/_shared` | Validaciones, verificación en la red, cursor de búsqueda y cálculo de totales, probados con Node. |
| Base de datos | `supabase/migrations` | Tablas, políticas, funciones atómicas de acreditación y programación con `pg_cron`. |

La consulta a la red usa la API compatible con Blockfrost del nodo Dandelion de GameChanger en Preprod (`https://ar03a.gamechanger.finance:2096/blockfrost/api/v0`).

## Requisitos

- Node.js 20.19 o superior (requisito de Vite 7).
- Un proyecto de Supabase con Auth (Google y usuarios anónimos), Edge Functions, `pg_cron`, `pg_net` y Vault.
- Claves de hCaptcha.
- GameChanger Wallet configurada en Preprod y tADA de prueba del [faucet de Cardano](https://docs.cardano.org/cardano-testnets/tools/faucet).

## Puesta en marcha local

```bash
npm install
cp .env.example .env
npm run dev
```

Completá `.env` con las variables públicas de la web:

| Variable | Uso |
|---|---|
| `VITE_SUPABASE_URL` | URL del proyecto de Supabase. |
| `VITE_SUPABASE_ANON_KEY` | Clave pública (anon) de Supabase. |
| `VITE_HCAPTCHA_SITE_KEY` | Clave pública del widget de hCaptcha. |
| `OINK_DEV_SUPABASE_URL`, `VITE_OINK_DEV_PROXY` | Opcionales: proxy local hacia Supabase para desarrollar sin cambiar CORS. |

Las Edge Functions leen estos secretos, que se configuran en Supabase y nunca van al navegador ni al repositorio: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `OINK_APP_URL` (URL HTTPS de la web), `OINK_HCAPTCHA_SECRET`, `OINK_HCAPTCHA_SITEKEY` y `SUPABASE_AUTH_CAPTCHA_SECRET`. La tarea programada toma `oink_project_url` y `oink_reconcile_token` de Supabase Vault.

## Pruebas

```bash
npm test
```

Las pruebas usan `node:test` y cubren el script de pago, la dirección de retorno, la creación de proyectos, los aportes, la verificación en la red, la conciliación, el cursor de búsqueda y la recuperación. Las pruebas de base de datos corren sobre PGlite, sin conectarse a Supabase.

## Despliegue

- **Web:** `npm run build` genera `dist/`, que se publica en Netlify. `netlify.toml` y `public/_redirects` envían todas las rutas a `index.html`.
- **Base de datos:** aplicar `supabase/migrations` en orden.
- **Funciones:** desplegar las carpetas de `supabase/functions` con la CLI de Supabase o desde el panel.

## Protocolo de metadatos propuesto

`docs/protocolo/` tiene ejemplos validados contra el esquema oficial de GCScript de una versión futura del protocolo. Esa versión usa una etiqueta de metadatos propia de Oink (en los ejemplos, `1234`, sin registrar) en lugar de la 674, y un registro del proyecto en la cadena firmado con la dirección receptora. Así, cualquiera podría reconstruir los proyectos y sus aportes solo con datos de la red. Todavía no está implementada.

## Documentación

- `design_draft.md`: diseño del MVP.
- `docs/protocolo/`: ejemplos del protocolo de metadatos propuesto.

## Limitaciones conocidas

- Solo Preprod y aportes fijos de 2 tADA.
- GameChanger agrega a cada pago una salida propia de 1 tADA (recompensa del nodo, etiqueta 73), así que quien aporta paga más que los 2 tADA del aporte.
- El acceso del creador usa Google; la recuperación por firma de la billetera existe en el servidor pero no en la interfaz.

## Licencia

MIT. Ver [LICENSE](LICENSE).
