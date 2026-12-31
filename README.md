# 💰 Presupuesto Familiar

Aplicación para llevar el presupuesto familiar a partir de los **correos de notificación del banco**
(BAC Credomatic, Costa Rica). Lee automáticamente las compras con tarjeta y las transferencias SINPE,
las **categoriza**, y las **compara con los ingresos** y con un presupuesto mensual por categoría.

```
Gmail (notificaciones BAC)
        │  cada hora
        ▼
Google Apps Script ──► Hoja de Google "Presupuesto"  (Movimientos · Presupuesto · Reglas · Resumen)
        │  doGet?token=…
        ▼
App web (GitHub Pages) ──► Resumen del mes · gastos vs. presupuesto · alertas · tendencia
```

## Qué hace

La app se organiza en cuatro secciones:

1. **Tarjetas de crédito**: cargue el estado de cuenta de cada tarjeta (PDF del cierre, Excel "a la fecha" o la página
   de la tarjeta en Banca en Línea impresa en PDF). La app verifica cargo por cargo que coincida con las compras que
   llegaron por correo, le muestra lo que falta y lo agrega con un clic. Una tabla resume todos los estados cargados y
   cuántos cargos faltan en cada uno.
   - **Saldo actual de cada tarjeta** (para cancelarla un día en particular), en colones y en dólares: parte del saldo
     del banco (el de Banca en Línea a la fecha de la consulta o, si no hay, el pago de contado del último estado), suma
     las compras que llegaron por correo y el banco aún no había incluido, y resta los pagos registrados después (estado
     bancario o estado "a la fecha"). El Balance muestra el total.
2. **Débitos**: cargue el estado de cada cuenta en colones o dólares (PDF del cierre o "Transacciones del mes"). La app
   verifica que cuadre con el banco y le asigna a cada movimiento la categoría del gasto; puede cambiarla antes de
   aplicar (y también en los que ya estaban registrados) y la app recuerda el destinatario.
3. **Balance**: cifras consolidadas por mes calendario: ingresos, gasto con tarjetas, gasto desde las cuentas, ahorro,
   balance y tasa de ahorro; el detalle del mes por categoría frente al presupuesto, transferencias y saldos.
4. **Presupuesto estimado**: presupuesto mensual por categoría.

Además, **Movimientos** lista todo (con filtros y la opción de agregar efectivo o pegar un correo) y **Datos** guarda la
conexión con la hoja de Google, el tipo de cambio y los respaldos. Si carga un archivo en la sección equivocada, la app
lo guarda donde corresponde y cambia a esa sección.

| Correo del banco | Se registra como |
|---|---|
| *Notificación de transacción* (tarjeta de crédito/débito) | **Gasto** (CRC o USD) |
| *Transferencia SINPE* recibida | **Ingreso** (p. ej. salario) |
| *Transferencia Local* recibida | **Ingreso** |
| *Transferencia SINPE en tiempo real* enviada | **Gasto** ("SINPE y transferencias", salvo excepción) |

- **Categorización automática** por comercio (Supermercado, Restaurantes, Salud, Transporte,
  Suscripciones, Compras en línea, Ropa, Hogar, Educación, Deporte, Paseos, Servicios,
  Diezmos y ofrendas, Ahorro e inversión, Otros). Si corrige la categoría de un movimiento, **solo
  cambia ese**. A los movimientos nuevos de un comercio la app les pone la categoría que **más usa** en él: si casi
  siempre Más x Menos es Supermercado, una compra puntual de otra cosa no cambia las demás ni las próximas.
- **Resumen mensual**: ingresos, gastos, balance, tasa de ahorro, gasto por categoría vs. presupuesto.
- **Alertas**: categorías que superan el presupuesto y **posibles cobros duplicados**
  (mismo comercio y monto en menos de 10 minutos).
- **Dólares** convertidos a colones con el tipo de cambio configurable.
- Movimientos manuales (efectivo, diezmos, alquiler…) y opción de **pegar el texto de un correo**.
- **Mes calendario y mes de corte**: cada movimiento indica las dos cosas (columnas `mesCalendario` y
  `mesCorte` en la hoja, "Mes calendario" y "Mes de corte" en la app y en el CSV).
  - El **Resumen** (app y hoja) agrupa por **mes calendario**, es decir, por la fecha real del gasto.
  - En **Movimientos**, el filtro de mes permite ver todos los meses, un mes calendario o un mes de corte.
  - El **mes de corte** sigue el día de corte de la tarjeta (`_diaCorte`; con 6, del 7 de un mes al 6 del
    siguiente) y es el que usa la pestaña **Estado de cuenta**. Igual que BAC, el periodo lleva el nombre
    del mes en que cierra: una compra del 2 de octubre es del mes calendario "Octubre 2026" y del corte
    "Octubre 2026 (7 set – 6 oct)"; una del 7 de octubre es de "Octubre 2026" y del corte "Noviembre 2026".
- **Estado de cuenta (PDF)**: al cierre de cada periodo cargue el PDF de BAC. Se lee en el navegador
  (no se sube a ningún servidor) y se concilia cargo por cargo con sus movimientos:
  - cargos que **no llegaron por correo** (peajes Compass, servicios domiciliados, IVA de servicios
    digitales…) y se pueden agregar al presupuesto con un clic;
  - compras con tarjeta de la app que **no aparecen** en el estado (compras cerca del corte que pasan al
    siguiente periodo, anulaciones, posibles cobros duplicados). Los SINPE y gastos en efectivo no se
    comparan aquí: los SINPE se concilian con el estado bancario;
  - pagos a la tarjeta, intereses del periodo y **pago de contado**;
  - gasto por categoría según el estado **vs. presupuesto**.

  Al aplicar la conciliación, cada movimiento queda asignado al periodo del estado de cuenta. El banco
  agrupa por fecha de registro, que puede ser uno o dos días después de la compra; así el resumen de
  cada periodo cuadra con el banco.
- **Estado de cuenta bancario (PDF)**: al cierre de cada mes cargue el PDF de la cuenta en **colones** o en
  **dólares** (mismo botón; la app reconoce si es de tarjeta o de cuenta). Cada línea se clasifica por la
  columna en que está (débito o crédito) y se verifica contra el cuadro resumen y el saldo del banco:
  - **entradas**: salario, transferencias recibidas (TEF, SINPE), intereses;
  - **salidas**: SINPE Móvil y transferencias enviadas (gasto), pagos de servicios (Liberty, ICE, AyA…),
    traslados a ahorros (Ahorro e inversión) y pagos de tarjeta (no son gasto);
  - las que ya llegaron por correo se vinculan; las demás se agregan con un clic, eligiendo **antes** el rubro
    del presupuesto de cada una (o "No es gasto"). Cada elección cambia solo esa línea; los próximos envíos a ese
    destinatario llegan con la categoría que más usa;
  - avisa de **posibles cobros duplicados** (mismo concepto y monto en 3 días o menos).

  El **Resumen** muestra las transferencias del mes (recibidas, enviadas, pagos de tarjeta) y las
  entradas, salidas y saldo de cada cuenta cargada.
- **Estados "a la fecha" (antes del cierre)**: el mismo botón acepta
  - el **Excel de la tarjeta** que BAC entrega antes del corte (p. ej. "Dic a la fecha"): fecha, comercio y monto en
    colones o dólares. El periodo sale del día de corte; los pagos ("PAGO RECIBIDO") se listan aparte y las compras de
    la app más recientes que el último movimiento aparecen como "el banco aún no la registra";
  - el PDF **"Transacciones del mes"** de la cuenta (Banca en Línea), que se verifica contra su resumen de totales.

  Se concilian igual que los estados del cierre. Al cargar después el estado oficial del mismo periodo, este reemplaza
  al parcial y reconoce lo que ya se agregó, sin duplicarlo.
- Se ignoran las autorizaciones de verificación en ₡0,00 / US$0,00.

### Decisiones de diseño importantes

- **Los SINPE y transferencias enviados son gasto**, porque el presupuesto se paga tanto con tarjeta como
  por transferencia. Caen en la categoría que indiquen las reglas (p. ej. "pizza" → Restaurantes) o, si no hay
  pista, en **"SINPE y transferencias"**. Las **excepciones** que no suman al gasto se marcan eligiendo una
  categoría del grupo **"No es gasto"** en Movimientos (o en la columna `categoria` de la hoja):
  - **Pago de tarjeta** (asignada sola desde el estado bancario): el gasto ya son las compras de la tarjeta;
  - **Entre cuentas propias**: el dinero sigue siendo de la familia;
  - **Transferencia (no es gasto)**: cualquier otra excepción (p. ej. un préstamo que le devolverán).

  La app aprende el destinatario (p. ej. un SINPE Móvil a "Huevos" → Supermercado) para los meses siguientes.
  Los SINPE que versiones anteriores dejaban como "Transferencias" pasan solos a gasto.
- **"Ahorro e inversión"** se muestra separado del gasto de consumo; los traslados a cuentas de ahorro
  (`DTR:Ahorros…`) caen ahí.
- **Privacidad**: este repositorio es público y **no contiene datos personales**. Los movimientos
  viven en su hoja de Google y en el `localStorage` de su navegador. La carpeta `datos/` está en
  `.gitignore`.

## Instalación

### 1. Hoja de Google + lector de Gmail (automático)

1. Cree una hoja nueva en [sheets.new](https://sheets.new) y llámela *Presupuesto Familiar*.
2. Menú **Extensiones → Apps Script**.
3. Borre el contenido de `Código.gs` y pegue **todo** el archivo
   [`apps-script/dist/Codigo.gs`](apps-script/dist/Codigo.gs).
4. En *Configuración del proyecto* (⚙️) active **“Mostrar el archivo de manifiesto appsscript.json”**
   y reemplace su contenido por [`apps-script/appsscript.json`](apps-script/appsscript.json).
5. Guarde, vuelva a la hoja y recárguela. Aparece el menú **💰 Presupuesto**.
6. **💰 Presupuesto → 1. Configurar**. Google pedirá permisos (lectura de Gmail y de esta hoja).
   Se importan los correos de los últimos 90 días y se programa una importación **cada hora**.
7. Ajuste en la hoja **Presupuesto** los montos por categoría, el `_tipoCambioUSD` y el `_diaCorte`
   (día de corte de la tarjeta; 0 = mes calendario). Si su hoja es anterior a esta versión, agregue la
   fila `_diaCorte` a mano.
8. Para fijar la categoría de un comercio, agréguelo a la hoja **Reglas** y use
   **💰 Presupuesto → Recategorizar con reglas**.

### 2. App web

1. En GitHub: **Settings → Pages → Source: GitHub Actions**. Al hacer *merge* a `main`, el flujo
   `Publicar app web` publica la carpeta `app/` en `https://kgodinezc.github.io/presupuesto/`.
2. En Apps Script: **Implementar → Nueva implementación → Aplicación web**
   (Ejecutar como: *yo*; Acceso: *cualquier persona*). Copie la URL que termina en `/exec`.
3. En la app web, pestaña **Datos**, pegue la URL y el token
   (**💰 Presupuesto → Ver token para la app web**) y pulse **Sincronizar ahora**.
   Desde entonces la app **se sincroniza sola**: al abrirse, al volver a su pestaña y cada 15 minutos
   mientras está abierta. El indicador del encabezado muestra la última sincronización; tóquelo para
   sincronizar al momento. El presupuesto (incluidas categorías propias que agregue en la hoja, como
   "Familia …") también se toma de la hoja.

> El token evita que alguien que conozca la URL vea sus datos. No lo comparta.

También puede usar la app sin Google: importe un respaldo JSON o agregue movimientos a mano.

## Desarrollo

```bash
npm test            # pruebas (Node 18+), con correos de ejemplo anonimizados
npm run build:gas   # regenera apps-script/dist/Codigo.gs
npm start           # sirve la app en http://localhost:8080
```

```
app/
  index.html, css/, js/app.js     interfaz web (sin dependencias)
  js/core/parser.js               lee correos del banco → movimiento
  js/core/categorias.js           categorías, reglas y categorizador
  js/core/resumen.js              periodos de corte, totales, presupuesto, alertas, tendencia
  js/core/estadoCuenta.js         lee el estado de cuenta de la tarjeta (PDF) y lo concilia con los movimientos
  js/core/estadoBancario.js       lee el estado de la cuenta bancaria (colones/dólares) y lo concilia
  js/core/xlsx.js                 lector mínimo de Excel (.xlsx) para el estado "a la fecha" de la tarjeta
  vendor/pdfjs/                   pdf.js 4.10 (Apache-2.0) para leer el PDF en el navegador
apps-script/
  Main.js                         Gmail → Hoja, disparador, API doGet
  appsscript.json                 manifiesto (zona horaria, permisos)
  dist/Codigo.gs                  archivo único generado para pegar en Apps Script
tests/                            pruebas y correos de ejemplo anonimizados
```

La lógica de `app/js/core/` es la misma en el navegador, en Apps Script y en las pruebas.

### Agregar otro banco

1. Guarde un correo de ejemplo **anonimizado** en `tests/fixtures/`.
2. Agregue un `parsearXxx()` en `app/js/core/parser.js` y su detección en `parsearCorreo()`.
3. Agregue el remitente a `CONFIG.CONSULTA_GMAIL` en `apps-script/Main.js`.
4. `npm test && npm run build:gas`.
