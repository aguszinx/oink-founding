# Oink Founding

> Micromecenazgo no custodial sobre Cardano, pensado para cobrar en **stablecoins**.

Oink Founding permite que cualquier persona publique un proyecto y reciba aportes directamente en su billetera, sin intermediarios que retengan los fondos. Quien aporta firma el pago con [GameChanger Wallet](https://gamechanger.finance/); Oink solo arma la intención de pago, la referencia y verifica el resultado en la cadena. **Oink nunca custodia fondos.**

## Por qué stablecoins

El objetivo del producto es que los proyectos se financien en **stablecoins nativas de Cardano** (por ejemplo USDM, DJED o iUSD), no en ADA. Para quien crea un proyecto, una meta de «500 USD» tiene sentido; una meta de «1.400 ADA» cambia de valor todos los días. Con una stablecoin:

- la meta y el progreso se leen en una unidad estable;
- quien aporta sabe exactamente cuánto da;
- el creador no queda expuesto a la volatilidad entre la campaña y el uso del dinero.

Cardano lo hace natural: las stablecoins son **tokens nativos** (multi-asset en el ledger, sin contratos ERC-20), así que viajan en la misma salida de una transacción que el ADA mínimo que la acompaña. El pago sigue siendo una transferencia directa de billetera a billetera.

### Estado actual

Este MVP corre en **Cardano Preprod** con un aporte fijo de **2 tADA**. Es deliberado: primero validamos de punta a punta el circuito completo —intento, firma en la billetera, retorno, verificación en la cadena, conciliación y recuperación— con el activo más simple. El cambio a stablecoins toca un conjunto acotado de piezas:

| Pieza | Hoy | Con stablecoins |
|---|---|---|
| GCScript de pago (`src/lib/gamechanger.js`) | Salida de 2 tADA | Salida con `policyId.assetName` de la stablecoin + ADA mínimo |
| Verificación (`supabase/functions/_shared/contribution-verification.mjs`) | Compara lovelace en la salida al proyecto | Compara la cantidad del activo (con sus decimales) en la misma salida |
| Proyecto | Meta en tADA | Meta y activo elegidos al crear, fijos después |
| Totales | Suma en lovelace | Suma por activo |

La regla de diseño se mantiene: el aporte se acredita solo cuando la red confirma la salida correcta, a la dirección correcta, con la referencia del intento. Lo que cambia es *qué* se cuenta, no *cómo* se confía.

## Capturas

Capturas tomadas del build local (`npm run dev`) en Preprod.

| Inicio (escritorio) | Inicio (móvil) |
|---|---|
| ![Inicio en escritorio](docs/capturas/inicio-desktop.png) | ![Inicio en móvil](docs/capturas/inicio-movil.png) |

**Crear proyecto:** el creador inicia sesión con Google antes de cargar los datos.

![Crear proyecto](docs/capturas/crear-desktop.png)

**Pruebas automatizadas** (`npm test`, Node `node:test` + PGlite):

```
# tests 76
# pass 76
# fail 0
```

## Decisiones de ingeniería

- **No custodial por construcción.** El backend no tiene claves ni firma transacciones. El pago se arma como GCScript y lo firma quien aporta.
- **El navegador no es fuente de verdad.** El hash que devuelve la billetera queda «en verificación»; solo una tarea del servidor que consulta la red puede acreditar.
- **Idempotencia y atomicidad en la base.** La acreditación, la conciliación y la reversión por reorganización son funciones SQL atómicas con guardas de versión; los totales no se pueden contar dos veces.
- **Recuperación ante pérdidas del retorno.** Si el usuario cierra la pestaña tras pagar, Oink encuentra el pago por la referencia del metadato 674 durante 24 h, y después acepta el hash manualmente.
- **Preprod = Mainnet.** El código no tiene ramas por red; pasar a Mainnet es configuración, no reescritura.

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

- Solo Preprod y aportes fijos de 2 tADA; el soporte de stablecoins es el siguiente paso (ver «Por qué stablecoins»).
- GameChanger agrega a cada pago una salida propia de 1 tADA (recompensa del nodo, etiqueta 73), así que quien aporta paga más que los 2 tADA del aporte.
- El acceso del creador usa Google; la recuperación por firma de la billetera existe en el servidor pero no en la interfaz.

## Licencia

MIT. Ver [LICENSE](LICENSE).
