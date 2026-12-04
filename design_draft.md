# Oink Founding — MVP en Preprod

- **Autor:** equipo de Oink Founding
- **Estado:** Borrador
- **Fecha:** 2026-11-29

## Visión general

Oink Founding permitirá publicar proyectos y recibir aportes de prueba en Cardano Preprod mediante GameChanger Wallet. Una página compartida mostrará el propósito del proyecto y el estado de sus aportes.

## El problema

Un creador necesita presentar su proyecto y recibir aportes en su propia dirección. Quienes aportan necesitan saber a qué proyecto contribuyen y ver cuándo su pago se acredita. Oink debe reconocer los pagos correspondientes a cada proyecto incluso si la persona cierra la ventana después de enviarlos.

## Objetivos

- Permitir que un creador publique un proyecto con nombre, descripción del uso de los fondos, meta en tADA y dirección receptora de Preprod.
- Permitir compartir la página pública y que el creador edite el nombre y la descripción tras iniciar sesión con Google.
- Permitir que otra persona elija un nombre visible o anonimato y apruebe un aporte de prueba de 2 tADA mediante GameChanger.
- Mostrar públicamente los aportes pendientes y confirmados, el total pendiente y el total confirmado.
- Acreditar cada aporte válido una vez tras verificarlo en Preprod, recuperar pagos cuando se pierde el retorno de la billetera y corregir el total ante una reorganización de cadena.

## Fuera de alcance

- Pagos en Mainnet.
- Elección de importes variables o stablecoins en la primera prueba.
- Cambios de meta o dirección receptora después de publicar.
- Acceso del creador mediante firma con la billetera receptora (CIP-8). Queda para una etapa posterior.

## Preguntas abiertas

- ¿Puede el servicio de Preprod elegido encontrar de forma confiable una transacción de Oink por su referencia dentro de las 24 horas de búsqueda?
- ¿Qué límites tendrán los campos ingresados por creadores y aportantes?

## Plan técnico

Oink utilizará Supabase Free para la base de datos y las funciones, y Netlify para publicar la aplicación. Se deben comprobar las consultas periódicas durante las 24 horas acordadas y las actualizaciones atómicas dentro de los límites gratuitos. Las funciones ejecutan la lógica de Oink y consultan una API de Preprod. La base conserva los proyectos, intentos y aportes para que su estado sea compartido entre dispositivos.

```mermaid
flowchart LR
  C[Creador] --> O[Oink]
  A[Persona que aporta] --> O
  O --> DB[(Base de datos)]
  O --> GC[GameChanger Wallet]
  GC --> NET[Cardano Preprod]
  F[Funciones de Oink] --> DB
  F --> API[API de Preprod]
  API --> NET
```

### Proyecto y acceso

Para crear, editar y listar proyectos, el creador inicia sesión con Google mediante Supabase Auth. Oink valida los campos y la dirección de Preprod, guarda el proyecto asociado a esa cuenta y genera un identificador y un enlace público. La página pública consulta el proyecto y sus aportes. Solo la cuenta dueña puede editar el nombre y la descripción. La meta y la dirección permanecen fijas. Este acceso no prueba que el creador controle la dirección receptora.

**Decisión (2026-12-02):** el MVP usa Google para el acceso del creador. GameChanger firma datos con `signDataWithAddress` (CIP-8). El código de recuperación por firma (`supabase/functions/recover-edit`, `supabase/functions/_shared/cip8.mjs`) se conserva, pero la interfaz no lo usa. Para retomarlo, hay que confirmar en el Playground que la respuesta incluye la firma y la clave pública, y probarla en Preprod.

### Inicio del aporte y GameChanger

Antes de abrir GameChanger, Oink registra un intento con una referencia única, proyecto y elección de nombre o anonimato. Genera una solicitud GCScript con esa referencia, la dirección fija y 2 tADA. La billetera permite revisar, firmar y enviar. Si devuelve un hash, Oink lo asocia al intento y muestra el aporte pendiente. Una cancelación informada se muestra a la persona y permite crear un intento nuevo, conservando una elección editable.

### Verificación y recuperación

Una función periódica busca transacciones por referencia durante 24 horas desde cada intento. Otra vía acepta un hash ingresado en la página pública, incluso después del plazo. Ambas vías comprueban en Preprod la referencia asociada al intento, la inclusión en un bloque y una salida de exactamente 2 tADA a la dirección fija del proyecto. La búsqueda por referencia, la paginación y la latencia del proveedor deben probarse con una transacción propia. Un error de consulta conserva el estado pendiente y se reintenta, sin atribuir un fallo al pago.

Cada salida válida se identifica por hash e índice de salida. La base registra la salida y actualiza los totales mediante una operación atómica. Transacciones distintas que reutilicen una referencia válida se registran por separado con el nombre o anonimato del intento. La referencia es pública y puede copiarse, por lo que ese nombre no prueba la identidad de quien paga.

Al comprobar la inclusión en el primer bloque, Oink suma el aporte al total confirmado y lo retira del pendiente. Un proceso posterior comprueba si el bloque sigue en la cadena. Si una reorganización retira la transacción, Oink revierte la acreditación, la muestra como pendiente y continúa comprobando si reaparece. La vigilancia dura 24 horas desde la primera inclusión: cada minuto durante los primeros 10 minutos, cada 10 minutos durante el resto de la primera hora y después una vez por hora. Si la transacción se retira, vuelve a pendiente mientras se comprueba si reaparece. Tras el plazo, Oink deja de vigilar automáticamente. Si la transacción retirada no reaparece al terminar las 24 horas, Oink la muestra como «No confirmada» y la retira del total pendiente.

### Estado público y límites de la integración

La página presenta los totales y la lista obtenidos de la base compartida. Un intento sin hash no aparece públicamente hasta que se encuentre su transacción. El aporte recuperado conserva la elección del intento original. La maqueta HTML es ilustrativa y no presta estos servicios. La prueba del flujo de billetera y envío requiere una sesión de usuario y dos direcciones de Preprod. El mecanismo de retorno y el formato final de la solicitud se confirmarán con las fuentes oficiales y el Playground antes de implementarlos.

## Alternativas consideradas

### Aporte de importe variable o en stablecoin

Se consideró permitir que la persona eligiera cuánto aportar o que utilizara una stablecoin de Cardano. Para la primera prueba, Se eligió un importe fijo de 2 tADA. Esto permite comprobar el recorrido y la verificación con una sola moneda y un monto conocido. Los importes variables y las stablecoins quedan para una etapa posterior.

### Prueba inicial entre dos billeteras con recuperación por hash

Se consideró comenzar con una transferencia entre dos billeteras y verificarla mediante el hash devuelto por la billetera o ingresado manualmente. Esta prueba puede ayudar a comprobar el envío y la verificación antes de completar la publicación y la búsqueda automática. Es una posible etapa de implementación. El MVP acordado conserva la recuperación automática por referencia durante 24 horas y la recuperación posterior mediante hash.

### Almacenamiento y ejecución

Se consideraron una base de datos administrada con un servidor de Oink, un servidor propio con su base de datos y un servicio administrado con base de datos y funciones. Se eligió la tercera opción para reducir la administración del servidor durante el MVP. Se eligió Supabase Free y se deben comprobar sus límites para el recorrido acordado.

### Decisión de proveedor y uso gratuito

Se eligió Supabase para la base de datos, las funciones y la ejecución programada, con el objetivo de mantener el MVP dentro de los límites del plan gratuito. Se contempla Netlify para publicar la aplicación. La implementación agrupará la búsqueda de intentos activos y evitará consultas a Preprod cuando no haya trabajo pendiente, sin perder la recuperación durante las 24 horas acordadas. Cada minuto, una tarea comprueba si hay intentos activos sin resolver o aportes pendientes que requieren seguimiento. Si los hay, agrupa el trabajo de búsqueda y verificación. Los intentos sin hash se buscan hasta cumplir 24 horas, aunque todavía no sean visibles como pendientes en la página pública. La tarea evita consultar Preprod cuando no hay trabajo. Las cuotas, la posibilidad de pausa por inactividad y el comportamiento al agotar recursos se deben verificar durante las pruebas. Si el proyecto se pausa o falla el proveedor, la búsqueda se interrumpe y debe retomarse al recuperar el servicio.

## Plan detallado de implementación

El MVP usará React con Vite para la interfaz, Netlify para publicarla y Supabase Free para PostgreSQL, funciones y programación periódica. Los nombres siguientes son archivos previstos. Su contenido y las integraciones se validarán durante la implementación.

1. **Preparar la aplicación.** Crear `package.json` y el archivo de bloqueo generado por el gestor elegido para dependencias y comandos, `index.html` como entrada, `vite.config.js` para la compilación, y `src/main.jsx` y `src/App.jsx` para iniciar la interfaz y organizar las pantallas. Crear `src/styles.css` para estilos adaptables y `netlify.toml` para publicar la compilación y dirigir las rutas públicas a la aplicación.
2. **Configurar la conexión.** Crear `.env.example` con los nombres de las variables públicas necesarias, `src/lib/supabase.js` para la conexión del navegador y `supabase/config.toml` para el entorno local de Supabase. Mantener las credenciales de servicio exclusivamente en el entorno del servidor.
3. **Guardar los datos.** Crear `supabase/migrations/001_initial.sql` para las tablas de proyectos, credenciales de edición, intentos y salidas de aportes, sus restricciones y políticas de acceso. La clave única de cada salida será hash e índice. Las operaciones de acreditación y reversión serán atómicas. La interfaz pública leerá solo los campos necesarios y no expondrá secretos de edición.
4. **Crear y editar proyectos.** Crear `src/pages/CreateProject.jsx`, `src/pages/ProjectPage.jsx` y `src/pages/EditProject.jsx` para los formularios y la página pública. Crear `supabase/functions/project/index.ts` para validar datos, crear los enlaces, proteger y comprobar el acceso privado y actualizar solo el nombre y la descripción. Guardar protegido el secreto del enlace y evitar que figure en los datos públicos.
5. **Recuperar edición.** Crear `supabase/functions/recover-edit/index.ts` para emitir desafíos únicos y temporales, verificar la firma y su relación con la dirección receptora, y reemplazar el enlace anterior de manera atómica. Probar primero el flujo oficial de GameChanger y documentar qué tipos de dirección admite. La estrategia para direcciones que no permitan verificar esta prueba queda por definir antes de completar la función.
6. **Iniciar aportes.** Crear `src/components/ContributionForm.jsx` para elegir nombre o anonimato y presentar cancelación y reintento. Crear `src/lib/gamechanger.js` y `supabase/functions/contribution/index.ts` para registrar el intento, preparar los parámetros del proyecto, iniciar la solicitud de GameChanger y capturar su resultado. Crear `gcscript/pay.gcscript` como fuente de la solicitud de 2 tADA con referencia única. Validar la dirección y red antes de ejecutar, seguir los contratos oficiales y evitar datos personales en metadatos públicos.
7. **Comprobar y recuperar pagos.** Crear `supabase/functions/reconcile/index.ts` para buscar referencias de intentos activos, consultar transacciones por hash, verificar bloque, referencia, salida y monto, y registrar cada salida una sola vez. Crear `supabase/migrations/002_schedule.sql` para programar cada minuto la comprobación de trabajo pendiente y evitar consultas externas innecesarias. Registrar los próximos momentos de revisión para aplicar las frecuencias acordadas y permitir reintentos seguros. La búsqueda sin retorno termina a las 24 horas. El ingreso público de hash también acepta intentos vencidos y pagos no confirmados, sujeto a verificación.
8. **Tratar cambios de cadena.** En la reconciliación, vigilar cada aporte confirmado durante 24 horas con la frecuencia acordada. Si se retira de la cadena, revertir atómicamente el total y mostrarlo pendiente. Si no reaparece al terminar la vigilancia, mostrar «No confirmada» y retirarlo del total pendiente. Distinguir errores del proveedor de una retirada comprobada.
9. **Mostrar estados y recuperación.** Crear `src/components/ContributionList.jsx` para mostrar los totales y la lista pública, y `src/components/RecoverContribution.jsx` para ingresar un hash y mostrar el resultado de la verificación. El estado de cada intento mantiene su elección original de nombre o anonimato.
10. **Validar el recorrido.** Crear `tests/contribution-reconciliation.test.js` para detectar duplicados, reintentos, recuperación tardía, errores de proveedor y reorganizaciones. Crear `tests/project-access.test.js` para edición, sustitución de credencial y autorización. Añadir pruebas del GCScript con las herramientas oficiales y registrar resultados en `tests/preprod-results.md`. Comprobar con dos billeteras de Preprod la creación, publicación, pago, cancelación, búsqueda por referencia, ingreso de hash y recuperación de edición. Las pruebas de firma y envío requieren la sesión del usuario. Si el nodo no permite buscar por referencia con la latencia necesaria, registrar el bloqueo y resolverlo antes de dar por cumplida la recuperación automática.
11. **Medir límites gratuitos.** En la prueba integrada, medir invocaciones, duración, consultas al nodo y consumo de base. Comprobar cómo se retoma el trabajo tras pausa o interrupción y qué sucede al agotar cuotas. La frecuencia y el diseño se revisarán si no cumplen simultáneamente el objetivo de rapidez y los límites gratuitos.

La lista de archivos es una propuesta de diseño sujeta a la selección del gestor de paquetes y a los resultados de las pruebas de GameChanger y Preprod. No se han creado estos archivos de implementación.
