import React from 'react';
import { createRoot } from 'react-dom/client';
import { Workspace } from './cloud/Workspace';
import './index.css';
import './cloud/cloud.css';

const invited = location.pathname === '/invite' || location.pathname === '/invite/';
let invitation = invited ? location.hash.slice(1) : '';
if (invited) history.replaceState(null, '', '/');
function takeInvitation() {
  const value = invitation;
  invitation = '';
  return value;
}

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('The root element is missing.');

createRoot(rootElement).render(
  <React.StrictMode>
    <Workspace invited={invited} takeInvitation={takeInvitation} />
  </React.StrictMode>,
);
