import { defineConfig } from 'void/config';

export default defineConfig({
  "routing": {
    "typedRoutes": true,
    "fallbacks": { "/*": "/" }
  },
  "head": {
    "titleTemplate": "%s | LINE CAST",
    "htmlAttrs": { "lang": "ja" },
    "meta": [
      { "charset": "utf-8" },
      { "name": "viewport", "content": "width=device-width, initial-scale=1" }
    ],
    "link": [
      { "rel": "preconnect", "href": "https://fonts.googleapis.com" },
      { "rel": "preconnect", "href": "https://fonts.gstatic.com", "crossorigin": "" },
      {
        "rel": "stylesheet",
        "href": "https://fonts.googleapis.com/css2?family=Noto+Sans+JP:wght@400;700&display=swap"
      }
    ]
  },
  "worker": {
    "compatibility_date": "2026-02-24"
  },
  "inference": {
    "bindings": {
      "db": "DB",
      "storage": "IMAGES"
    }
  }
});
