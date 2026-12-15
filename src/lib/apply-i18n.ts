/**
 * The words around an apply form in the languages a listing can be shown in.
 * Pure, and shared by the apply page (server) and the form (client). Only the
 * page's own wording is translated: the job, the listing and the questions are
 * the employer's, written in whatever language they chose. Answers are stored
 * as they always were (a yes/no answer is still "Yes" or "No"), so knockouts,
 * tools and reports read the same whatever the applicant saw.
 *
 * Errors from the server arrive in English; `localError` swaps the ones the
 * form can show for this language and leaves anything else as it came.
 */

export const LANGUAGES = ["en", "es", "fil"] as const;
export type Lang = (typeof LANGUAGES)[number];
export const LANGUAGE_NAMES: Record<Lang, string> = { en: "English", es: "Spanish", fil: "Filipino" };

export function asLang(v: unknown): Lang {
  return (LANGUAGES as readonly string[]).includes(String(v)) ? (v as Lang) : "en";
}

export type ApplyStrings = {
  htmlLang: string;
  // The page around the form
  pay: string;
  type: string;
  where: string;
  team: string;
  employment: Record<string, string>;
  hiringNow: string;
  about: (company: string) => string;
  apply: string;
  applyNow: string;
  tenMinutes: string;
  closed: string;
  preview: string;
  hiringWith: string;
  thanks: (company: string) => string;
  receiptEmailed: string;
  receiptNotEmailed: string;
  // The form
  submit: string;
  sending: string;
  doneTitle: string;
  whatNext: string;
  defaultNext: string[];
  thanksForTime: string;
  answered: (filled: number, total: number) => string;
  draftRestored: string;
  draftSaved: string;
  notice: string;
  /** The talent-pool box: may the company keep the application for other roles. */
  poolConsent: (company: string) => string;
  whatItRecords: string;
  readNotice: string;
  fullName: string;
  email: string;
  taskMinutes: (n: number) => string;
  taskPlaceholder: string;
  oneFile: (what: string) => string;
  accept: Record<"image" | "pdf" | "image_or_pdf", string>;
  yes: string;
  no: string;
  required: string;
  words: (n: number, max: number) => string;
  fileTooLarge: string;
  needsAnotherLook: string;
  somethingWrong: string;
  offline: string;
  // A video answer
  videoIntro: (seconds: number) => string;
  cameraOn: string;
  cameraFailed: string;
  startRecording: string;
  stop: string;
  left: (time: string) => string;
  ready: string;
  recordAgain: string;
  attachVideo: string;
  uploadVideo: string;
  errors: Record<string, string>;
};

const en: ApplyStrings = {
  htmlLang: "en",
  pay: "Pay",
  type: "Type",
  where: "Where",
  team: "Team",
  employment: { full_time: "Full time", part_time: "Part time", contract: "Contract", internship: "Internship", temporary: "Temporary" },
  hiringNow: "Hiring now",
  about: (c) => `About ${c || "us"}`,
  apply: "Apply",
  applyNow: "Apply now",
  tenMinutes: "Most people finish in about ten minutes.",
  closed: "This role isn't taking applications any more.",
  preview: "Preview: this listing is still a draft. Applications sent now are kept.",
  hiringWith: "Hiring with",
  thanks: (c) => `Thanks for applying${c ? ` to ${c}` : ""}.`,
  receiptEmailed: "A confirmation is on its way to your email, with a link to check where your application stands.",
  receiptNotEmailed: "A confirmation isn't emailed, so this page is your receipt.",
  submit: "Send application",
  sending: "Sending…",
  doneTitle: "Your application is in.",
  whatNext: "What happens next",
  defaultNext: [
    "The team reads every application themselves. Nothing here declines anyone on its own.",
    "If it's a fit, you'll get an email with a few more questions or a time to talk.",
    "Either way, you'll hear back. Keep an eye on the inbox you gave us.",
  ],
  thanksForTime: "Thanks for your time.",
  answered: (f, t) => `${f} of ${t} answered`,
  draftRestored: "Picked up where you left off. Saved on this device.",
  draftSaved: "Saved on this device.",
  notice:
    "This form notes how each written answer is entered (typed, pasted, or filled in some other way) and shares that with the hiring team. It keeps counts and timings, not your keystrokes, and nothing is sent until you press the button. Until then your answers are saved in this browser only, so a refresh doesn't lose them. Using tools to help you write is your call; this just lets the team see how the answer got here. It also counts, without knowing who you are, how far people get through the form.",
  poolConsent: (c) => `You may keep my application and contact me about other roles at ${c || "this company"}.`,
  whatItRecords: "What it records",
  readNotice: "Read the whole notice",
  fullName: "Full name",
  email: "Email",
  taskMinutes: (n) => `Should take about ${n} minutes. Do it your way; there's no trick.`,
  taskPlaceholder: "Your work goes here.",
  oneFile: (w) => `One file, up to 10 MB: ${w}.`,
  accept: { image: "an image (PNG, JPEG, WebP, GIF or HEIC)", pdf: "a PDF", image_or_pdf: "an image or a PDF" },
  yes: "Yes",
  no: "No",
  required: "(required)",
  words: (n, m) => `${n} of about ${m} words`,
  fileTooLarge: "That file is too large. Try a smaller one.",
  needsAnotherLook: "Some answers need another look.",
  somethingWrong: "Something went wrong. Try again in a moment.",
  offline: "Couldn't reach the server. Check your connection and try again.",
  videoIntro: (s) => `Up to ${s} seconds. You can watch it back and try again before sending.`,
  cameraOn: "Turn on camera",
  cameraFailed: "The camera didn't open. Allow it in your browser, or attach a video file below.",
  startRecording: "Start recording",
  stop: "Stop",
  left: (t) => `${t} left`,
  ready: "Ready to send",
  recordAgain: "Record again",
  attachVideo: "or attach a video file",
  uploadVideo: "Upload a video instead",
  errors: {},
};

const es: ApplyStrings = {
  htmlLang: "es",
  pay: "Sueldo",
  type: "Tipo",
  where: "Dónde",
  team: "Equipo",
  employment: { full_time: "Tiempo completo", part_time: "Medio tiempo", contract: "Contrato", internship: "Prácticas", temporary: "Temporal" },
  hiringNow: "Contratando ahora",
  about: (c) => (c ? `Sobre ${c}` : "Sobre nosotros"),
  apply: "Postúlate",
  applyNow: "Postúlate ahora",
  tenMinutes: "La mayoría termina en unos diez minutos.",
  closed: "Este puesto ya no recibe postulaciones.",
  preview: "Vista previa: este anuncio sigue en borrador. Las postulaciones enviadas ahora se guardan.",
  hiringWith: "Contrata con",
  thanks: (c) => `Gracias por postularte${c ? ` a ${c}` : ""}.`,
  receiptEmailed: "Te llegará una confirmación por correo, con un enlace para ver en qué va tu postulación.",
  receiptNotEmailed: "No se envía confirmación por correo, así que esta página es tu comprobante.",
  submit: "Enviar postulación",
  sending: "Enviando…",
  doneTitle: "Recibimos tu postulación.",
  whatNext: "Qué sigue",
  defaultNext: [
    "El equipo lee cada postulación personalmente. Nada aquí rechaza a nadie de forma automática.",
    "Si encajas, recibirás un correo con algunas preguntas más o una propuesta para hablar.",
    "En cualquier caso, tendrás respuesta. Revisa el correo que nos diste.",
  ],
  thanksForTime: "Gracias por tu tiempo.",
  answered: (f, t) => `${f} de ${t} respondidas`,
  draftRestored: "Retomamos donde lo dejaste. Guardado en este dispositivo.",
  draftSaved: "Guardado en este dispositivo.",
  notice:
    "Este formulario registra cómo se escribe cada respuesta (tecleada, pegada o completada de otra forma) y lo comparte con el equipo de contratación. Guarda conteos y tiempos, no tus pulsaciones, y no se envía nada hasta que presionas el botón. Mientras tanto, tus respuestas se guardan solo en este navegador, así que no se pierden si recargas la página. Usar herramientas para ayudarte a escribir es decisión tuya; esto solo le muestra al equipo cómo llegó la respuesta. También cuenta, sin saber quién eres, hasta dónde llega la gente en el formulario.",
  poolConsent: (c) => `Pueden guardar mi solicitud y contactarme por otros puestos en ${c || "esta empresa"}.`,
  whatItRecords: "Qué registra (en inglés)",
  readNotice: "Leer el aviso completo",
  fullName: "Nombre completo",
  email: "Correo electrónico",
  taskMinutes: (n) => `Debería tomar unos ${n} minutos. Hazlo a tu manera; no hay truco.`,
  taskPlaceholder: "Escribe aquí tu trabajo.",
  oneFile: (w) => `Un archivo, de hasta 10 MB: ${w}.`,
  accept: { image: "una imagen (PNG, JPEG, WebP, GIF o HEIC)", pdf: "un PDF", image_or_pdf: "una imagen o un PDF" },
  yes: "Sí",
  no: "No",
  required: "(obligatoria)",
  words: (n, m) => `${n} de unas ${m} palabras`,
  fileTooLarge: "Ese archivo es demasiado grande. Prueba con uno más pequeño.",
  needsAnotherLook: "Algunas respuestas necesitan revisión.",
  somethingWrong: "Algo salió mal. Inténtalo de nuevo en un momento.",
  offline: "No pudimos conectar con el servidor. Revisa tu conexión e inténtalo de nuevo.",
  videoIntro: (s) => `Hasta ${s} segundos. Puedes verlo y volver a intentarlo antes de enviarlo.`,
  cameraOn: "Encender la cámara",
  cameraFailed: "La cámara no se abrió. Permítela en tu navegador o adjunta un archivo de video abajo.",
  startRecording: "Empezar a grabar",
  stop: "Detener",
  left: (t) => `quedan ${t}`,
  ready: "Listo para enviar",
  recordAgain: "Grabar de nuevo",
  attachVideo: "o adjunta un archivo de video",
  uploadVideo: "Subir un video en su lugar",
  errors: {
    "This one is required.": "Esta es obligatoria.",
    "That doesn't look like an email address.": "Eso no parece un correo electrónico.",
    "That email address doesn't look right.": "Ese correo electrónico no parece correcto.",
    "Paste a full link starting with http.": "Pega un enlace completo que empiece con http.",
    "Enter a number.": "Escribe un número.",
    "Choose yes or no.": "Elige sí o no.",
    "Choose one of the options.": "Elige una de las opciones.",
    "Choose from the options.": "Elige entre las opciones.",
    "That's longer than this form accepts.": "Es más largo de lo que acepta este formulario.",
    "Some answers need another look.": "Algunas respuestas necesitan revisión.",
    "A candidate needs a name.": "Escribe tu nombre.",
    "This listing has closed.": "Este anuncio ya cerró.",
    "You've already applied for this role with that email address. We have your application.":
      "Ya te postulaste a este puesto con ese correo. Tenemos tu postulación.",
    "Record a short video to answer this one.": "Graba un video corto para responder esta.",
    "Record a video here, or attach a WebM or MP4.": "Graba un video aquí o adjunta un WebM o MP4.",
    "That video is over 40 MB. Record a shorter one.": "Ese video pesa más de 40 MB. Graba uno más corto.",
    "That file is over 10 MB. Try a smaller one or a screenshot.": "Ese archivo pesa más de 10 MB. Prueba con uno más pequeño o una captura de pantalla.",
  },
};

const fil: ApplyStrings = {
  htmlLang: "fil",
  pay: "Sahod",
  type: "Uri",
  where: "Saan",
  team: "Team",
  employment: { full_time: "Full time", part_time: "Part time", contract: "Kontrata", internship: "Internship", temporary: "Pansamantala" },
  hiringNow: "Naghahanap ngayon",
  about: (c) => (c ? `Tungkol sa ${c}` : "Tungkol sa amin"),
  apply: "Mag-apply",
  applyNow: "Mag-apply na",
  tenMinutes: "Karamihan ay natatapos sa mga sampung minuto.",
  closed: "Hindi na tumatanggap ng aplikasyon ang posisyong ito.",
  preview: "Preview: draft pa ang listing na ito. Itatabi ang mga aplikasyong ipapadala ngayon.",
  hiringWith: "Hiring gamit ang",
  thanks: (c) => `Salamat sa pag-apply${c ? ` sa ${c}` : ""}.`,
  receiptEmailed: "May darating na kumpirmasyon sa email mo, may link para makita kung nasaan na ang aplikasyon mo.",
  receiptNotEmailed: "Walang kumpirmasyong ipapadala sa email, kaya ang page na ito ang resibo mo.",
  submit: "Ipadala ang aplikasyon",
  sending: "Ipinapadala…",
  doneTitle: "Natanggap na ang aplikasyon mo.",
  whatNext: "Ano ang susunod",
  defaultNext: [
    "Binabasa mismo ng team ang bawat aplikasyon. Walang awtomatikong tumatanggi rito.",
    "Kung bagay ka, makakatanggap ka ng email na may ilan pang tanong o oras para mag-usap.",
    "Anuman ang mangyari, makakatanggap ka ng sagot. Abangan ang inbox na ibinigay mo.",
  ],
  thanksForTime: "Salamat sa oras mo.",
  answered: (f, t) => `${f} sa ${t} ang nasagot`,
  draftRestored: "Itinuloy mula sa huling iniwan mo. Naka-save sa device na ito.",
  draftSaved: "Naka-save sa device na ito.",
  notice:
    "Itinatala ng form na ito kung paano inilagay ang bawat nakasulat na sagot (tinype, pinaste, o sa ibang paraan) at ibinabahagi ito sa hiring team. Bilang at oras lang ang itinatago nito, hindi ang mga keystroke mo, at walang ipinapadala hangga't hindi mo pinipindot ang button. Hanggang doon, naka-save lang ang mga sagot mo sa browser na ito, kaya hindi mawawala kahit i-refresh mo. Ikaw ang bahala kung gagamit ka ng tools sa pagsusulat; ipinapakita lang nito sa team kung paano nabuo ang sagot. Binibilang din nito, nang hindi alam kung sino ka, kung hanggang saan umaabot ang mga tao sa form.",
  poolConsent: (c) => `Puwedeng itago ang aplikasyon ko at kontakin ako para sa ibang posisyon sa ${c || "kompanyang ito"}.`,
  whatItRecords: "Ano ang itinatala (sa Ingles)",
  readNotice: "Basahin ang buong paalala",
  fullName: "Buong pangalan",
  email: "Email",
  taskMinutes: (n) => `Mga ${n} minuto ito. Gawin mo sa sarili mong paraan; walang daya rito.`,
  taskPlaceholder: "Dito ilagay ang gawa mo.",
  oneFile: (w) => `Isang file, hanggang 10 MB: ${w}.`,
  accept: { image: "isang larawan (PNG, JPEG, WebP, GIF o HEIC)", pdf: "isang PDF", image_or_pdf: "isang larawan o PDF" },
  yes: "Oo",
  no: "Hindi",
  required: "(kailangan)",
  words: (n, m) => `${n} sa mga ${m} salita`,
  fileTooLarge: "Masyadong malaki ang file. Subukan ang mas maliit.",
  needsAnotherLook: "May mga sagot na kailangang tingnan ulit.",
  somethingWrong: "May nagkamali. Subukan ulit maya-maya.",
  offline: "Hindi maabot ang server. Tingnan ang koneksyon mo at subukan ulit.",
  videoIntro: (s) => `Hanggang ${s} segundo. Mapapanood mo ito at puwedeng ulitin bago ipadala.`,
  cameraOn: "Buksan ang camera",
  cameraFailed: "Hindi bumukas ang camera. Payagan ito sa browser mo, o mag-attach ng video file sa ibaba.",
  startRecording: "Simulan ang pag-record",
  stop: "Ihinto",
  left: (t) => `${t} na lang`,
  ready: "Handa nang ipadala",
  recordAgain: "Mag-record ulit",
  attachVideo: "o mag-attach ng video file",
  uploadVideo: "Mag-upload na lang ng video",
  errors: {
    "This one is required.": "Kailangang sagutan ito.",
    "That doesn't look like an email address.": "Mukhang hindi ito email address.",
    "That email address doesn't look right.": "Mukhang mali ang email address na ito.",
    "Paste a full link starting with http.": "Mag-paste ng buong link na nagsisimula sa http.",
    "Enter a number.": "Maglagay ng numero.",
    "Choose yes or no.": "Pumili ng oo o hindi.",
    "Choose one of the options.": "Pumili ng isa sa mga opsyon.",
    "Choose from the options.": "Pumili mula sa mga opsyon.",
    "That's longer than this form accepts.": "Mas mahaba ito kaysa tinatanggap ng form.",
    "Some answers need another look.": "May mga sagot na kailangang tingnan ulit.",
    "A candidate needs a name.": "Ilagay ang pangalan mo.",
    "This listing has closed.": "Sarado na ang listing na ito.",
    "You've already applied for this role with that email address. We have your application.":
      "Nakapag-apply ka na sa posisyong ito gamit ang email na iyan. Nasa amin na ang aplikasyon mo.",
    "Record a short video to answer this one.": "Mag-record ng maikling video para sagutin ito.",
    "Record a video here, or attach a WebM or MP4.": "Mag-record ng video dito, o mag-attach ng WebM o MP4.",
    "That video is over 40 MB. Record a shorter one.": "Lampas 40 MB ang video. Mag-record ng mas maikli.",
    "That file is over 10 MB. Try a smaller one or a screenshot.": "Lampas 10 MB ang file. Subukan ang mas maliit o isang screenshot.",
  },
};

const ALL: Record<Lang, ApplyStrings> = { en, es, fil };

export function applyStrings(lang: Lang | string | null | undefined): ApplyStrings {
  return ALL[asLang(lang)];
}

/** A server error in this language when the form knows it, else as it came. */
export function localError(t: ApplyStrings, message: string): string {
  return t.errors[message] ?? message;
}
