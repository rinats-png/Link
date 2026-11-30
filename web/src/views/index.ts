import { registerFallbackView, registerView } from './registry';
import { ChatView } from './chat/ChatView';
import { NoteView } from './note/NoteView';
import { CardView } from './card/CardView';
import { ImageView } from './image/ImageView';
import { WebView } from './web/WebView';
import { CanvasView } from '../canvas/CanvasView';
import { FocusView } from '../focus/FocusView';
import { FallbackView } from './FallbackView';

/** Central registration. Modules replace the component files, keeping their exported names. */
registerView('chat', ChatView);
registerView('note', NoteView);
registerView('card', CardView);
registerView('image', ImageView);
registerView('web', WebView);
registerView('canvas', CanvasView);
registerView('focus', FocusView);
registerFallbackView(FallbackView);
