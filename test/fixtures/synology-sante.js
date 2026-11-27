export const donnees = {
  'SYNO.DSM.Info': { uptime: 86402, temperature: 43, serial: 'serial-factice' },
  'SYNO.Core.System': { serial: 'serial-factice', cpu_temp: 49 },
  'SYNO.Core.System.Utilization': { cpu: { total_load: 12 }, network: [
    { device: 'eth0', rx: 0, tx: 1300, ip: '192.0.2.42' }, { device: '192.0.2.42', tx: 99 },
  ] },
  'SYNO.Storage.CGI.Storage': {
    disks: [{ bay: 1, device: '/dev/sda', smart_status: 'failing', status: 'normal', serial: 'serial-factice' },
      { bay: 2, device: 'https://exemple.invalid/', status: 'normal' }],
    volumes: [{ id: 'volume_1', status: 'degraded', size: { total: '1000', used: '400' } }],
    storagePools: [{ pool_child: [{ id: 'volume_1' }], raid_type: 'raid6', status: 'repairing', progress: 33 }],
  },
  'SYNO.Storage.CGI.Smart': { smartInfo: [
    { id: 5, raw: '8' }, { id: 9, raw: '27000' }, { id: 194, raw: '40' },
  ], remain_life: 79 },
  'SYNO.Core.SecurityScan.Status': { sysStatus: 'risk', score: 50,
    items: { system: { fail: { warning: 2, danger: 1 }, failSeverity: 'danger', message: '192.0.2.42' } } },
  'SYNO.Core.Hardware.FanSpeed': { dual_fan_speed: 'coolfan', fans: [{ rpm: 950 }] },
  'SYNO.Core.Upgrade.Server': { update: { available: true, version: 'DSM 7.1.1-42962 Update 6', url: 'https://exemple.invalid/' } },
};
