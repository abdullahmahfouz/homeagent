import { Component, Suspense, lazy } from 'react';
import { MAP_INIT_FAILED } from '../lib/mapError.js';

// Mapbox is most of the app's JavaScript, so it loads after the chat is usable.
const ListingMap = lazy(() => import('./ListingMap.jsx').then(m => ({ default: m.ListingMap })));

// Keeps a map failure inside the map: without it, an error here would unmount
// the whole app, including a chat that still works.
class MapErrorBoundary extends Component {
  state = { error: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (error.code === MAP_INIT_FAILED) {
      return (
        <div className="map-placeholder" role="alert">
          <b>Map unavailable</b>
          This browser could not start WebGL, so the map cannot draw. The chat and
          the listing results work as usual.
        </div>
      );
    }
    // Usually a dropped connection, or a deploy that replaced the file this page
    // points at. A reload fixes both, and chats are saved in the browser.
    return (
      <div className="map-placeholder" role="alert">
        <b>Map could not load</b>
        The chat and the listing results work as usual.
        <button className="ghost" onClick={() => window.location.reload()}>Reload page</button>
      </div>
    );
  }
}

// Set VITE_MAPBOX_TOKEN in .env.local and restart Vite. Without a token this
// renders a placeholder and never downloads Mapbox.
export function MapPanel(props) {
  if (!import.meta.env.VITE_MAPBOX_TOKEN) {
    return (
      <div className="map-placeholder">
        <b>Map</b>
        Set <code>VITE_MAPBOX_TOKEN</code> in <code>.env.local</code> and restart Vite to enable. Free token at <code>account.mapbox.com</code>.
      </div>
    );
  }
  return (
    <MapErrorBoundary>
      <Suspense fallback={<div className="map-placeholder" role="status">Loading map…</div>}>
        <ListingMap {...props}/>
      </Suspense>
    </MapErrorBoundary>
  );
}
