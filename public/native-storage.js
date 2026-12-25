// Tauri 2 exposes invoke through withGlobalTauri in native builds.
const tauriInvoke = window.__TAURI__?.core?.invoke;
const isNative = typeof tauriInvoke === 'function';
window.BukNativeStorage = {
  isNative,
  async read() { return isNative ? await tauriInvoke('load_local_state') : null; },
  async write(json) { if (isNative) await tauriInvoke('save_local_state', { json }); },
  async path() { return isNative ? await tauriInvoke('local_state_path') : 'browser storage'; }
};
window.dispatchEvent(new Event('buk-native-storage-ready'));
