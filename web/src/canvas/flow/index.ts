/**
 * Flow UI: name bar, start field, "wartet auf dich", log, arrow and frame menus, running arrows.
 * Loaded for its side effects from CanvasView.
 */
import { registerGroupBar } from '../api';
import { FlowBar } from './FlowBar';
import './state';
import './menus';
import './connect';
import './flow.css';

registerGroupBar(FlowBar);
