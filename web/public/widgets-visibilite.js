// Certains widgets actionnent la maison ou donnent accès au réseau local.
export function widgetReservePrive(widget) {
  if (!widget || typeof widget.type !== 'string') return true;
  if (['prive-camera', 'prive-lumieres', 'prive-reseau'].includes(widget.type)) return true;
  return widget.type === 'prive-appareil' && ['appletv', 'playstation', 'xbox'].includes(widget.config?.appareil);
}
