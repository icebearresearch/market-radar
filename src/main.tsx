import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { Receipts } from './Receipts';
import './styles.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing application root');
createRoot(root).render(<React.StrictMode>{location.search.includes('receipt')?<Receipts/>:<App/>}</React.StrictMode>);
