# Obra Clara

Este repositorio publica la **demo pública** en [seguimiento.enercoruna.com](https://seguimiento.enercoruna.com): sin registro ni inicio de sesión, con un selector **Empresa / Cliente** y datos de ejemplo. Todo lo que el visitante hace se guarda solo en su pestaña del navegador; al recargar, abrir otra pestaña o pulsar «Reiniciar», la demo vuelve al principio. La demo no se conecta a ninguna base de datos.

El modo se elige en `config.js`:

- `MODE = 'demo'`: demostración (este repositorio). Usa `demo-backend.js`, que imita en el navegador las funciones de Supabase que utiliza la app.
- `MODE = 'app'`: aplicación real, para otro repositorio y subdominio. Solo inicio de sesión (las cuentas las crea Obra Clara; no hay «Crear cuenta»), conectada al proyecto de Supabase indicado en `SUPABASE_URL` y `SUPABASE_ANON_KEY`. Nunca pongas la clave secreta `service_role` en el código.

`clasico.html` redirige a la página principal; la interfaz clásica ya no se publica.

Para probar en local, desde esta carpeta: `python3 -m http.server 8000 --bind 127.0.0.1` y abre <http://127.0.0.1:8000/>. El enlace de cliente de la obra de ejemplo es <http://127.0.0.1:8000/?o=demo-marta-calle-real-12>.
