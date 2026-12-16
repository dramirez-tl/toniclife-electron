import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { QueryProvider } from './providers/QueryProvider';
import { StaffToolsScreen } from './screens/StaffToolsScreen';
import { STAFF_TOOLS_WINDOW } from './lib/staffTools';
import './index.css';

// El mismo build pinta las dos ventanas: la caja y, con ?window=staff-tools, las
// herramientas del modo staff. La segunda no monta <App />: sin licencia, ni
// conexión en vivo, ni cola de ventas.
const isStaffTools =
  new URLSearchParams(window.location.search).get('window') === STAFF_TOOLS_WINDOW;

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryProvider>
      {isStaffTools ? <StaffToolsScreen /> : <App />}
    </QueryProvider>
  </React.StrictMode>,
);
