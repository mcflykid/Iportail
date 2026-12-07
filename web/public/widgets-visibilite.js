// Certains widgets actionnent la maison, donnent accès au réseau local ou sont voulus privés.
export function widgetReservePrive(widget) {
  if (!widget || typeof widget.type !== 'string') return true;
  if (['prive-camera', 'prive-lumieres', 'prive-stats-temperature-cpu'].includes(widget.type)) return true;
  return widget.type === 'prive-appareil' && ['appletv', 'playstation', 'xbox'].includes(widget.config?.appareil);
}
