import { listenBusinessRoutes } from './business-numbers';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Root } from './root';
import './styles.css';
import './night.css';

const element = document.getElementById('root');
if (!element) throw new Error('Application root is missing.');

listenBusinessRoutes();
createRoot(element).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
