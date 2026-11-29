// En las direcciones públicas el panel de admin no existe: /admin muestra la página 404, igual que cualquier ruta que no
// hay. En local y en la dirección propia del panel funciona. Se listan las públicas (no la del panel) para que el código
// publicado no la nombre. index.html repite esta misma comprobación antes de que cargue la aplicación.
export const adminAvailable = !/^(www\.)?baznova\.(com|cu)\.?$/i.test(window.location.hostname);
