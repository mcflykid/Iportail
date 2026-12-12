import { widgetDuModule } from './modules-apps.js';
// Certains widgets actionnent la maison, donnent accès au réseau local ou sont voulus privés.
export function widgetReservePrive(widget) {
  if (!widget || typeof widget.type !== 'string') return true;
  if (widget.type === 'actualites' && widget.config?.variante === 'sujet') return true;
  if (widgetDuModule(widget.type)?.prive) return true;
  if (['prive-camera', 'prive-lumieres', 'prive-stats-temperature-cpu'].includes(widget.type)) return true;
  // Santé SMART des disques (#753) : privée tant qu'aucune décision ne la publie.
  if (widget.type === 'disques' && [widget.config?.source, widget.config?.variante].includes('smart')) return true;
  return widget.type === 'prive-appareil' && ['appletv', 'playstation', 'xbox'].includes(widget.config?.appareil);
}
