import sanitizeHtml from "sanitize-html";

const SAFE_STYLE_VALUE = /^(?!.*(?:url\s*\(|expression\s*\(|javascript:|vbscript:|@import|behavior\s*:|-moz-binding))[^<>]*$/i;

const STYLE_PROPERTIES = [
  "color",
  "background",
  "background-color",
  "font",
  "font-family",
  "font-size",
  "font-style",
  "font-weight",
  "line-height",
  "letter-spacing",
  "text-align",
  "text-decoration",
  "text-indent",
  "text-transform",
  "vertical-align",
  "white-space",
  "word-break",
  "word-wrap",
  "direction",
  "margin",
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "padding",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "border",
  "border-top",
  "border-right",
  "border-bottom",
  "border-left",
  "border-color",
  "border-style",
  "border-width",
  "border-radius",
  "border-collapse",
  "border-spacing",
  "width",
  "min-width",
  "max-width",
  "height",
  "min-height",
  "max-height",
  "display",
  "float",
  "clear",
  "overflow",
  "list-style",
  "list-style-type",
  "table-layout",
];

const ALLOWED_STYLES = {
  "*": Object.fromEntries(STYLE_PROPERTIES.map((property) => [property, [SAFE_STYLE_VALUE]])),
};

const ALLOWED_TAGS = [...sanitizeHtml.defaults.allowedTags, "img", "font", "center", "big", "strike"];

const COMMON_ATTRIBUTES = ["style", "align", "valign", "width", "height", "bgcolor", "dir", "title", "lang"];

const ALLOWED_ATTRIBUTES = {
  "*": COMMON_ATTRIBUTES,
  a: ["href", "name", "target", "rel"],
  img: ["src", "alt", "border"],
  table: ["border", "cellpadding", "cellspacing"],
  td: ["colspan", "rowspan", "nowrap"],
  th: ["colspan", "rowspan", "nowrap", "scope"],
  col: ["span"],
  colgroup: ["span"],
  font: ["color", "face", "size"],
  ol: ["start", "type"],
  li: ["value"],
};

const NON_TEXT_TAGS = ["script", "style", "textarea", "option", "noscript", "title", "head", "xml", "template"];

const DATA_IMAGE = /^data:image\/(?:png|jpe?g|gif|webp);base64,[a-z0-9+/=\s]+$/i;

export type SanitizeOptions = {
  allowRemoteImages: boolean;
  inlineImages?: Map<string, string>;
};

export const normalizeContentId = (value: string) => value.trim().replace(/^<|>$/g, "").toLowerCase();

export const sanitizeMailHtml = (html: string, { allowRemoteImages, inlineImages }: SanitizeOptions) => {
  let remoteImagesBlocked = 0;
  const content = sanitizeHtml(html, {
    allowedTags: ALLOWED_TAGS,
    allowedAttributes: ALLOWED_ATTRIBUTES,
    allowedStyles: ALLOWED_STYLES,
    allowedSchemes: ["http", "https", "mailto", "tel"],
    allowedSchemesByTag: { img: allowRemoteImages ? ["https", "data"] : ["data"] },
    allowProtocolRelative: false,
    nonTextTags: NON_TEXT_TAGS,
    enforceHtmlBoundary: true,
    transformTags: {
      a: (tagName, attribs) => ({
        tagName,
        attribs: { ...attribs, target: "_blank", rel: "noopener noreferrer nofollow" },
      }),
      img: (tagName, attribs) => {
        const { src = "", ...rest } = attribs;
        const source = src.trim();
        if (source.toLowerCase().startsWith("cid:")) {
          const inline = inlineImages?.get(normalizeContentId(source.slice(4)));
          return { tagName, attribs: inline ? { ...rest, src: inline } : rest };
        }
        if (DATA_IMAGE.test(source)) return { tagName, attribs: { ...rest, src: source } };
        if (/^https?:/i.test(source) && !allowRemoteImages) {
          remoteImagesBlocked += 1;
          return { tagName, attribs: rest };
        }
        return { tagName, attribs: source ? { ...rest, src: source } : rest };
      },
    },
  });
  return { content, remoteImagesBlocked: remoteImagesBlocked > 0 };
};

export const sanitizeOutgoingHtml = (html: string) =>
  sanitizeMailHtml(html, { allowRemoteImages: true }).content;

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

export const textToHtml = (text: string) =>
  text.replace(/[&<>"']/g, (char) => ESCAPES[char] ?? char).replace(/\r?\n/g, "<br>");
