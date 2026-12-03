// Precarga (node -r) que fija «hoy» solo para pruebas: TCS_NOW (ISO) pasa a ser el instante actual del
// proceso y el reloj sigue avanzando desde ahí. Sin la variable no hace nada.
const fixed = process.env.TCS_NOW;
if (fixed) {
  const RealDate = Date;
  const offset = RealDate.parse(fixed) - RealDate.now();
  class FakeDate extends RealDate {
    constructor(...args) { if (args.length === 0) super(RealDate.now() + offset); else super(...args); }
    static now() { return RealDate.now() + offset; }
  }
  globalThis.Date = FakeDate;
}
