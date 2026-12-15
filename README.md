# Mini Antojos — tienda en línea

Tienda de llaveros artesanales con carrito, pedidos, seguimiento por folio y panel de ventas. Vende en Estados Unidos: precios en dólares, pedidos por WhatsApp y pago por Zelle.

## Qué incluye

- **Tienda** (`/`): una sola página en español e inglés (portada con papel picado, cuenta regresiva a Navidad, catálogo con fotos y videos, promoción compra 3 y llévate el 4.º gratis, foto de historia, preguntas). El cliente arma su pedido y lo manda **por WhatsApp** ya escrito. El número de WhatsApp y el Instagram salen de **Ajustes** en el panel. Los productos de la tienda están en `PRODUCTOS` dentro de `public/index.html`. Tiene música de fondo opcional y se puede instalar como app.
- **Panel** (`/admin`): resumen de ventas, pedidos con estados (nuevo → confirmado → pagado → enviado → entregado, o cancelado), notas internas, ajuste de total para pedidos especiales, productos con fotos, video y existencias, y ajustes de la tienda.
- Las existencias bajan al recibir un pedido y se regresan si el pedido se cancela.

## Publicar en Render

El archivo `render.yaml` crea todo: el servidor de la tienda y la base de datos.

1. Entra a https://render.com y crea tu cuenta con **GitHub**.
2. Arriba a la derecha: **New → Blueprint**.
3. Elige el repositorio `app` (si no sale, dale permiso a Render para verlo).
4. Render lee `render.yaml` y te pide **ADMIN_PASSWORD**: escribe la contraseña que usarás para entrar al panel.
5. Dale **Apply** / **Deploy**. En unos minutos te da la dirección de la tienda (algo como `mini-antojos.onrender.com`).
6. Entra a esa dirección + `/admin`, y en **Ajustes** pon tus datos de Zelle.

Después de esto, cada cambio que se suba a la rama `main` se publica solo.

## Variables de entorno

| Variable | Para qué |
|---|---|
| `DATABASE_URL` | Conexión a PostgreSQL. Sin ella, los datos se guardan en `data.json` (solo para pruebas). |
| `ADMIN_PASSWORD` | Contraseña del panel `/admin`. |
| `SESSION_SECRET` | Texto aleatorio largo para firmar la sesión del panel. |
| `STORE_WHATSAPP` | Número de WhatsApp inicial con código de país (ej. `1555...` para Estados Unidos). Se puede cambiar en Ajustes. |
| `NODE_ENV` | `production` en el servidor. |

En Render ya quedan configuradas con `render.yaml`; solo escribes `ADMIN_PASSWORD`.

## Correr en tu computadora

```
npm install
npm start
```

Abre http://localhost:3000. El panel está en http://localhost:3000/admin (contraseña local: `admin`).
