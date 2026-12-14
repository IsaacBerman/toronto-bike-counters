# Observing the City

## Homepage icons

Every page on the homepage has a 32×32 pixel icon in `app/components/pixel-icons.js`, inspired by Mac OS 8 Finder icons. A new page gets a new icon there, drawn to the rules written at the top of that file. Draw fills only; the file adds the outline and top-left shading itself. In development it warns in the server log when an icon breaks a rule it can test. Fix every warning, then look at the icon zoomed in and next to the others on the homepage.
