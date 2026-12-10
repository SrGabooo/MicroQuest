# 🗺️ MicroQuest — Explora tu ciudad como un videojuego

🔗 **Demo:** https://microquest-xi.vercel.app

Convierte la ciudad en un videojuego: descubre lugares, completa misiones geolocalizadas y gana puntos para subir en la clasificación.

## Problema
Muchas personas desconocen lugares interesantes de su propia ciudad y no existen suficientes experiencias interactivas para descubrirlos.

## Solución
MicroQuest permite crear misiones geolocalizadas que otros usuarios pueden completar: visitar un parque, encontrar un monumento, descubrir un lugar histórico, completar una ruta turística o visitar un punto recomendado por otro usuario.

## MVP
| # | Funcionalidad | Dónde |
|---|---|---|
| 1 | Mapa con misiones | `features/explore` (Leaflet + OpenStreetMap) |
| 2 | Crear misión colocando un marcador | Botón **+ Crear misión** → toca el mapa → formulario |
| 3 | Consultar misiones disponibles | `features/missions` (filtros, búsqueda, orden por cercanía) |
| 4 | Marcar misión como completada | Popup del mapa o tarjeta de misión, **solo estando a menos de 100 m** (validado en Supabase) |
| 5 | Sumar puntos al participante | Vista `leaderboard` en PostgreSQL |
| 6 | Clasificación | `features/ranking` (podio + lista, en tiempo real) |

## Experiencia de juego
1. **Bienvenida:** ingresas tu *nickname* y activas tu ubicación en tiempo real.
2. **Ciudad detectada:** arriba del mapa aparece tu ciudad (Nominatim / OpenStreetMap).
3. **Mapa en recuadro:** te muestra como una personita con tu nickname, que se mueve contigo.
4. **Lugares más visitados:** debajo del mapa, con nombre y foto. Se descubren automáticamente la primera vez que alguien juega en una ciudad (Wikidata, Wikipedia y Wikimedia Commons) y se guardan en Supabase para todos.
5. **Ruta de ida:** al tocar un lugar se dibuja la ruta a pie (OSRM de routing.openstreetmap.de), que se recalcula mientras caminas.
6. **Usuario guardado en el dispositivo:** el nickname, el id de jugador, la ubicación activada y tus visitas quedan en el navegador; al volver entras directo.
7. **Visitas:** cada lugar cuenta cuántas veces lo visitaste (pausa de 30 min entre visitas). La primera visita da los puntos.
8. **Recomendar lugar:** agregas restaurantes, parques, canchas, tiendas, farmacias… con su ubicación en el mapa. Se guardan en *Mis lugares* como privados y puedes activar que los vean los demás.
9. **Cambiar ciudad:** con "🌎 Cambiar ciudad" puedes ver los lugares de otra ciudad (las que ya tienen lugares o cualquiera que busques; si es nueva, se descubren sus lugares al momento). Para registrar visitas hay que estar en el lugar. "📍 Volver a mi ciudad" regresa a tu ubicación.
10. **Niveles "Conocer &lt;ciudad&gt;":** cuantos más lugares visitas (a menos de 100 m), más subes: Recién llegado → Turista curioso → Explorador → Conocedor → Guía local → Leyenda.

## Arquitectura
```
Angular (standalone + signals, zoneless)
├── core/        SupabaseService · ParticipantService · QuestStore (Realtime) · LocationService
│                CityService · place-discovery · RouteService · levels
├── shared/      Diálogo de nombre · Toasts
└── features/
    ├── onboarding/ Nickname + permiso de ubicación
    ├── explore/   Ciudad, nivel, mapa en recuadro, lugares con foto y rutas
    ├── recommend/ Recomendar lugar (tipo, ubicación, público/privado)
    ├── my-places/ Mis lugares: visitados (con conteo) y recomendados
    ├── missions/  Listado de misiones
    └── ranking/   Clasificación
Supabase: PostgreSQL (RLS) · Realtime
Leaflet + OpenStreetMap: ubicación y exploración
Vercel: hosting
```

## Base de datos (Supabase)
Migraciones en [`supabase/migrations`](supabase/migrations):
- `missions` y `mission_completions` (esquema del enunciado, más `category` y `created_by`).
- `participants`: identidad ligera (uuid guardado en el navegador + nombre visible).
- Vista `leaderboard`: puntos totales y misiones completadas por participante.
- RLS activado: lectura e inserción públicas (prototipo), sin edición ni borrado de misiones.
- Función `complete_mission()`: única vía para completar una misión. Calcula en el servidor la distancia (Haversine) entre el jugador y la misión y rechaza si supera 100 m (+ hasta 50 m de tolerancia por precisión del GPS). La inserción directa en `mission_completions` está bloqueada.
- Realtime habilitado en las tres tablas.
- `place_visits` + vista `place_stats`: todas las visitas (repetibles) y su conteo por lugar. Se registran solo con `visit_place()`, que valida distancia y pausa de 30 min.
- Lugares privados: `missions.is_public`. La app envía la cabecera `x-participant-id` y RLS (`requesting_participant()`) muestra los privados solo a su creador, que también puede editarlos o borrarlos.
- `cities`: ciudades cuyos lugares ya fueron descubiertos; las misiones guardan `city`, `photo_url`, `popularity` y `external_id` (id de Wikidata/Wikipedia, único).

## Desarrollo local
```bash
npm install
npm start          # http://localhost:4200
npm run build      # dist/microquest/browser
```
La URL y la *anon key* de Supabase están en `src/environments/environment.ts` (la anon key es pública por diseño; los permisos los controla RLS).

## Deploy
Desplegado en Vercel (`vercel.json` incluye el rewrite SPA). El proyecto está conectado a este repositorio: cada push a `main` se despliega automáticamente en producción.
