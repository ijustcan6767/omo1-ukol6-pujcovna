# Půjčovna ferratového vybavení

Školní aplikace pro Ú6 předmětu OMO1 podle podkladů Ú1–Ú5. Tým: Lukáš Vaníček a Matyáš Hermann.

Rezervace a zapůjčení ferratových setů, sedacích úvazků a přileb pro jednu i více osob.

**[Otevřít aplikaci](https://ijustcan6767.github.io/omo1-ukol6-pujcovna/)**

## Spuštění na počítači

Je potřeba Node.js 18.18 nebo novější. Ve složce projektu spusťte:

```powershell
npm start
```

Otevřete [http://127.0.0.1:3000](http://127.0.0.1:3000). Instalace dalších balíčků není potřeba. Stejně funguje příkaz `node server.mjs`.

| Účet | Heslo | Činnost |
| --- | --- | --- |
| `recepce` | `Demo123!` | Požadavky, smlouvy, platby, zápis zapůjčení a ukončení |
| `technik` | `Demo123!` | Příprava, kontroly, náhrady a předání vybavení |
| `vedouci` | `Demo123!` | Posouzení jiné sestavy |

## Použití

Recepce založí požadavek s kontaktem, termínem a vybavením. Technik sestavu připraví a zkontroluje. Recepce ověří doklad, uloží podepsanou smlouvu a zaeviduje půjčovné i kauci. Technik předá pokyny a vybavení a uloží podepsaný předávací protokol. Recepce následně zapíše zapůjčení. Další postup je dostupný v části Průvodce.

Node.js ukládá společná data do složky `data-ferraty` a kontroluje přihlášení i role. Spouštějte jen jeden server nad stejnými daty. Na GitHub Pages jde o ukázku s daty v daném prohlížeči a přepínáním demonstračních rolí; zařízení mezi sebou rezervace nesdílejí.

Používejte testovací údaje. Inventář a ceny jsou modelové, platby se pouze evidují a odesílání zpráv je simulované. Podepsané soubory PDF/PNG/JPEG mají limit 1 MiB. Vrácení vybavení je samostatný navazující proces.

## Automatické testy

```powershell
npm test
```
