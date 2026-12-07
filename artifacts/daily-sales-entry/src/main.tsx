import { createRoot } from 'react-dom/client';

import App from './App';
import LoginGate from './LoginGate';

import './index.css';

createRoot(document.getElementById('root')!).render(<LoginGate><App /></LoginGate>);
