import { memo, useId } from 'react'
import { getBuddyCostumeById, getBuddyMotionPreset } from '../../buddy/buddyManifest'

/**
 * Editable inline 2.5D JDLX Buddy Little Penguin SVG rig built directly from
 * the supplied asset pack (`480×480` coordinate system & exact layer pivots).
 *
 * Uses per-instance namespaced gradient IDs (`useId`) and class selectors so
 * multiple Buddy instances (e.g., header companion + Settings preview) can
 * mount simultaneously with valid HTML and independent animations.
 */
function JdlxBuddySvg({
  state = 'idle',
  expression = 'default',
  costumeId = 'classic_gold',
  accessories = [],
  motionIntensity = 'normal',
  facing = 'right',
  size = 36,
  paused = false,
  className = '',
  decorative = true,
}) {
  const rawUid = useId()
  const uid = rawUid.replace(/[^a-zA-Z0-9_-]/g, '')
  const costume = getBuddyCostumeById(costumeId)
  const motion = getBuddyMotionPreset(motionIntensity)
  const isVibeAny = state === 'vibe' || state === 'vibe_chill' || state === 'vibe_dj' || state === 'vibe_wave'
  const showHeadphones = isVibeAny || accessories.includes('headphones')
  const isFainted = state === 'fainted' || expression === 'fainted'
  const isDizzy = state === 'dizzy' || expression === 'dizzy'
  const isOuch = state === 'ouch' || expression === 'ouch'
  const isFunny = state === 'funny' || expression === 'funny'
  const isLove = state === 'love' || expression === 'love'
  const isMiss = state === 'miss' || expression === 'miss'
  const isInnocent = state === 'innocent' || state === 'inspect_type' || state === 'peek_behind' || expression === 'innocent'
  const isLaugh = state === 'laugh' || state === 'vibe_wave' || expression === 'laugh'
  const isSleep = !isFainted && !isDizzy && !isOuch && !isFunny && !isLove && !isMiss && !isLaugh && (state === 'sleep' || state === 'vibe_chill' || expression === 'sleepy')
  const isWink = !isFainted && !isDizzy && !isOuch && !isFunny && !isLove && !isMiss && !isLaugh && expression === 'wink'
  const isExcited = !isFainted && !isDizzy && !isOuch && !isFunny && !isLove && !isMiss && (expression === 'excited' || state === 'celebrate' || state === 'vibe_dj' || state === 'flip' || state === 'run' || state === 'slide')
  const isHappy = !isFainted && !isDizzy && !isOuch && !isFunny && !isMiss && (isLove || isLaugh || isVibeAny || expression === 'happy' || state === 'greet' || state === 'sit_perch')
  const isWideEyes = !isFainted && !isDizzy && !isOuch && !isFunny && !isLove && !isMiss && !isLaugh && (isInnocent || expression === 'curious' || state === 'air' || state === 'drag' || state === 'peek' || state === 'climb' || state === 'climb_caught' || state === 'search')
  const isSearching = state === 'search'
  const isGuiding = state === 'guide'
  const isSecretHush = state === 'secret_hush'
  const isHandsBehindBack = state === 'think_walk'
  const isThinking = state === 'think' || state === 'think_walk'
  const blushOpacity = isFainted ? 0.36 : isLove ? 1 : isExcited || isLaugh || isOuch || isInnocent || isFunny || isMiss ? 0.94 : isHappy || isWink ? 0.86 : isSleep ? 0.48 : 0.72

  const id = (name) => `jb-${name}-${uid}`
  const fillUrl = (name) => `url(#${id(name)})`

  const wingsGroup = (
    <>
      <g className="jb-wing-left">
        <path d="M151 272 C128 274 109 296 103 321 C96 347 108 366 123 366 C140 365 155 340 162 317 Q170 293 163 280Z" fill={fillUrl('cloth')} stroke="#543A27" strokeWidth="5" />
        <path d="M115 329 Q119 304 142 288" stroke={costume.sleeveHighlight} strokeWidth="4" fill="none" opacity=".72" />
        <path d="M104 345 Q119 354 133 353" fill="none" stroke={costume.pocketStroke} strokeWidth="3" />
        <path d="M104 348 Q98 363 112 375 Q122 385 133 374 Q141 366 136 354Z" fill={fillUrl('head')} stroke="#252630" strokeWidth="4" />
      </g>

      <g className="jb-wing-right">
        <path d="M329 272 C352 274 371 296 377 321 C384 347 372 366 357 366 C340 365 325 340 318 317 Q310 293 317 280Z" fill={fillUrl('cloth')} stroke="#543A27" strokeWidth="5" />
        <path d="M365 329 Q361 304 338 288" stroke={costume.sleeveHighlight} strokeWidth="4" fill="none" opacity=".72" />
        <path d="M376 345 Q361 354 347 353" fill="none" stroke={costume.pocketStroke} strokeWidth="3" />
        <path d="M376 348 Q382 363 368 375 Q358 385 347 374 Q339 366 344 354Z" fill={fillUrl('head')} stroke="#252630" strokeWidth="4" />
      </g>
    </>
  )

  const rigStyle = {
    width: size,
    height: size,
    '--jb-speed': String(motion.speed),
    '--jb-amp': String(motion.amp),
  }

  return (
    <span
      className={`jb-rig-wrap ${className}`}
      data-buddy-state={state}
      data-buddy-motion={motion.id}
      data-buddy-facing={facing}
      data-buddy-paused={paused ? 'true' : 'false'}
      style={rigStyle}
      aria-hidden={decorative || undefined}
    >
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 480 480"
        width={size}
        height={size}
        className="jb-rig"
        role={decorative ? undefined : 'img'}
        aria-label={decorative ? undefined : 'JDLX Buddy — Buffy'}
      >
        <defs>
          <linearGradient id={id('hood')} x1="0" y1="0" x2=".8" y2="1" gradientUnits="objectBoundingBox">
            <stop stopColor={costume.hoodStops[0]} />
            <stop offset=".42" stopColor={costume.hoodStops[1]} />
            <stop offset="1" stopColor={costume.hoodStops[2]} />
          </linearGradient>
          <linearGradient id={id('cloth')} x1="0" y1="0" x2=".72" y2="1">
            <stop stopColor={costume.clothStops[0]} />
            <stop offset=".55" stopColor={costume.clothStops[1]} />
            <stop offset="1" stopColor={costume.clothStops[2]} />
          </linearGradient>
          <linearGradient id={id('hood-lining')} x1="0" y1="0" x2=".9" y2="1">
            <stop stopColor={costume.liningStops[0]} />
            <stop offset="1" stopColor={costume.liningStops[1]} />
          </linearGradient>
          <radialGradient id={id('head')} cx=".38" cy=".2" r=".85">
            <stop stopColor="#55565D" />
            <stop offset=".62" stopColor="#383941" />
            <stop offset="1" stopColor="#24262D" />
          </radialGradient>
          <linearGradient id={id('cream')} x1="0" y1="0" x2=".7" y2="1">
            <stop stopColor="#FFFFFF" />
            <stop offset=".72" stopColor="#FFF8EC" />
            <stop offset="1" stopColor="#F1E9DB" />
          </linearGradient>
          <linearGradient id={id('orange')} x1="0" y1="0" x2=".55" y2="1">
            <stop stopColor="#FFDA90" />
            <stop offset=".54" stopColor="#FFA94D" />
            <stop offset="1" stopColor="#E97D28" />
          </linearGradient>
          <linearGradient id={id('eye')} x1="0" y1="0" x2="0" y2="1">
            <stop stopColor="#171B26" />
            <stop offset="1" stopColor="#393843" />
          </linearGradient>
          <radialGradient id={id('cheek')}>
            <stop stopColor="#FFA790" stopOpacity={blushOpacity} />
            <stop offset="1" stopColor="#FF9D84" stopOpacity="0" />
          </radialGradient>
          <linearGradient id={id('headset')} x1="0" x2="1" y1="0" y2="1">
            <stop stopColor="#59606C" />
            <stop offset="1" stopColor="#20232D" />
          </linearGradient>
          <radialGradient id={id('lens')} cx=".32" cy=".28" r=".78">
            <stop stopColor="#FFFFFF" stopOpacity=".86" />
            <stop offset=".42" stopColor="#BAE6FD" stopOpacity=".56" />
            <stop offset="1" stopColor="#38BDF8" stopOpacity=".36" />
          </radialGradient>
        </defs>

        <g className="jb-ground">
          <ellipse cx="240" cy="436" rx="125" ry="13" fill="#24262D" opacity=".16" />
          <ellipse cx="240" cy="435" rx="83" ry="7" fill="#24262D" opacity=".11" />
        </g>

        <g className="jb-character" strokeLinecap="round" strokeLinejoin="round">
          <g className="jb-foot-left">
            <path d="M189 397 C170 401 147 415 148 427 C149 436 170 439 188 435 C206 435 223 429 221 420 L217 402Z" fill={fillUrl('orange')} stroke="#4B3325" strokeWidth="4.5" />
            <path d="M156 426 Q170 422 180 427 M184 430 Q192 422 201 426" fill="none" stroke="#BC6C2B" strokeWidth="2.2" opacity=".65" />
            <path d="M161 417 Q180 408 197 415" stroke="#FFE2A5" strokeWidth="3" fill="none" opacity=".72" />
          </g>

          <g className="jb-foot-right">
            <path d="M291 397 C310 401 333 415 332 427 C331 436 310 439 292 435 C274 435 257 429 259 420 L263 402Z" fill={fillUrl('orange')} stroke="#4B3325" strokeWidth="4.5" />
            <path d="M324 426 Q310 422 300 427 M296 430 Q288 422 279 426" fill="none" stroke="#BC6C2B" strokeWidth="2.2" opacity=".65" />
            <path d="M319 417 Q300 408 283 415" stroke="#FFE2A5" strokeWidth="3" fill="none" opacity=".72" />
          </g>

          {/* During think_walk, paint wings BEFORE torso so hands genuinely tuck behind back */}
          {isHandsBehindBack && wingsGroup}

          <g className="jb-body">
            <path d="M180 249 Q240 218 300 249 C333 270 349 320 340 374 Q332 419 240 422 Q148 419 140 374 C131 320 147 270 180 249Z" fill={fillUrl('head')} stroke="#252630" strokeWidth="5" />
            <ellipse cx="240" cy="363" rx="79" ry="52" fill={fillUrl('cream')} />
            <g className="jb-costume">
              <path d="M166 255 Q201 244 240 249 Q279 244 314 255 Q330 273 338 314 L344 371 Q344 387 326 391 Q240 407 154 391 Q136 387 136 371 L142 314 Q150 273 166 255Z" fill={fillUrl('cloth')} stroke="#543A27" strokeWidth="5" />
              <path d="M148 370 Q240 388 332 370 L333 383 Q240 401 147 383Z" fill={costume.hemShade} opacity=".6" />
              <path d="M159 276 Q151 309 151 335" fill="none" stroke={costume.sleeveHighlight} strokeWidth="4" opacity=".65" />
              <path d="M210 337 Q240 344 270 337 L290 367 Q291 378 278 380 Q240 385 202 380 Q189 378 190 367Z" fill={costume.pocketFill} stroke={costume.pocketStroke} strokeWidth="2.6" />
              <path d="M196 362 L213 344 M284 362 L267 344" stroke={costume.pocketHighlight} strokeWidth="3.3" fill="none" />
              <g className="jb-brand-badge" transform="translate(240 319)">
                <rect x="-26" y="-10" width="52" height="20" rx="6" fill={costume.badgeBg} stroke="#4D3725" strokeWidth="1.4" />
                <text x="0" y="4" textAnchor="middle" fontFamily="DejaVu Sans, system-ui, sans-serif" fontSize="11" fontWeight="800" letterSpacing="1.3" fill={costume.badgeText}>
                  JDLX
                </text>
              </g>
            </g>
          </g>

          {!isHandsBehindBack && wingsGroup}

          <g className="jb-head-rig">
            <g className="jb-hood-back">
              <path d="M240 39 C149 34 87 88 80 171 C75 232 110 270 167 289 Q240 318 313 289 C370 270 405 232 400 171 C393 88 331 34 240 39Z" fill={fillUrl('hood')} stroke="#543A27" strokeWidth="5.5" />
              <path d="M95 164 C102 101 157 51 233 49" stroke={costume.hoodHighlight} strokeWidth="6" fill="none" opacity=".85" />
              <path d="M270 49 Q341 62 376 122" stroke={costume.pocketStroke} strokeWidth="2.5" fill="none" opacity=".66" strokeDasharray="3 6" />
              <path d="M84 197 Q90 263 166 288 Q240 314 314 288 Q390 263 396 197" stroke={costume.hemShade} strokeWidth="3.5" fill="none" opacity=".65" />
              <path d="M240 63 C163 59 108 107 105 181 C104 238 152 283 211 290 Q240 294 269 290 C328 283 376 238 375 181 C372 107 317 59 240 63Z" fill={fillUrl('hood-lining')} stroke="#543A27" strokeWidth="3.6" />
            </g>

            <g className="jb-face">
              <path d="M240 76 C173 73 120 115 117 181 C114 241 165 278 240 279 C315 278 366 241 363 181 C360 115 307 73 240 76Z" fill={fillUrl('head')} stroke="#24262D" strokeWidth="3.8" />
              <path d="M133 150 Q147 100 207 88" fill="none" stroke="#93929B" strokeWidth="4" opacity=".24" />
              <path d="M240 163 C218 119 168 121 147 156 C124 194 143 240 180 256 C198 265 221 268 240 267 C259 268 282 265 300 256 C337 240 356 194 333 156 C312 121 262 119 240 163Z" fill={fillUrl('cream')} />
              <ellipse cx="166" cy="218" rx="25" ry="16" fill={fillUrl('cheek')} />
              <ellipse cx="314" cy="218" rx="25" ry="16" fill={fillUrl('cheek')} />

              {!isSleep && !isFainted && !isDizzy && !isOuch && !isFunny && !isLove && !isMiss && !isLaugh && (
                <>
                  <g className="jb-eye-left">
                    <ellipse cx="195" cy={state === 'inspect_type' ? 198 : 190} rx={isInnocent ? 15.5 : 13.5} ry={isWideEyes ? 22.5 : 19} fill={fillUrl('eye')} />
                    <ellipse cx="189.5" cy={state === 'inspect_type' ? 191 : 183} rx={isExcited || isInnocent ? 6.4 : 4.8} ry={isExcited || isInnocent ? 8.1 : 6.3} fill="#fff" />
                    <circle cx="201" cy={state === 'inspect_type' ? 206 : 198} r={isExcited || isInnocent ? 3.8 : 2.5} fill="#fff" opacity=".92" />
                    {isInnocent && <circle cx="195" cy={state === 'inspect_type' ? 210 : 202} r="2.1" fill="#E0F2FE" opacity=".88" />}
                  </g>
                  {isWink ? (
                    <path d="M271 191 Q285 178 299 191" fill="none" stroke="#24262D" strokeWidth="5.2" strokeLinecap="round" />
                  ) : (
                    <g className="jb-eye-right">
                      <ellipse cx="285" cy={state === 'inspect_type' ? 198 : 190} rx={isInnocent ? 15.5 : 13.5} ry={isWideEyes ? 22.5 : 19} fill={fillUrl('eye')} />
                      <ellipse cx="279.5" cy={state === 'inspect_type' ? 191 : 183} rx={isExcited || isInnocent ? 6.4 : 4.8} ry={isExcited || isInnocent ? 8.1 : 6.3} fill="#fff" />
                      <circle cx="291" cy={state === 'inspect_type' ? 206 : 198} r={isExcited || isInnocent ? 3.8 : 2.5} fill="#fff" opacity=".92" />
                      {isInnocent && <circle cx="285" cy={state === 'inspect_type' ? 210 : 202} r="2.1" fill="#E0F2FE" opacity=".88" />}
                    </g>
                  )}
                </>
              )}

              {isLove && (
                <g className="jb-love-eyes">
                  <path d="M195 206 C174 192 172 170 185 168 C191 167 195 174 195 177 C195 174 199 167 205 168 C218 170 216 192 195 206Z" fill="#F43F5E" stroke="#9F1239" strokeWidth="2.8" />
                  <path d="M285 206 C264 192 262 170 275 168 C281 167 285 174 285 177 C285 174 289 167 295 168 C308 170 306 192 285 206Z" fill="#F43F5E" stroke="#9F1239" strokeWidth="2.8" />
                  <ellipse cx="187" cy="177" rx="3.8" ry="2.6" fill="#FFE4E6" opacity=".92" transform="rotate(-24 187 177)" />
                  <ellipse cx="277" cy="177" rx="3.8" ry="2.6" fill="#FFE4E6" opacity=".92" transform="rotate(-24 277 177)" />
                </g>
              )}

              {isMiss && (
                <g className="jb-miss-eyes">
                  <path d="M178 168 Q191 162 206 168" fill="none" stroke="#35313A" strokeWidth="3.6" strokeLinecap="round" />
                  <path d="M274 168 Q289 162 302 168" fill="none" stroke="#35313A" strokeWidth="3.6" strokeLinecap="round" />
                  <ellipse cx="195" cy="192" rx="15" ry="21.5" fill={fillUrl('eye')} />
                  <ellipse cx="190" cy="184" rx="6.2" ry="7.6" fill="#fff" />
                  <circle cx="201" cy="200" r="3.6" fill="#BAE6FD" opacity=".95" />
                  <ellipse cx="285" cy="192" rx="15" ry="21.5" fill={fillUrl('eye')} />
                  <ellipse cx="280" cy="184" rx="6.2" ry="7.6" fill="#fff" />
                  <circle cx="291" cy="200" r="3.6" fill="#BAE6FD" opacity=".95" />
                  <path d="M180 212 Q183 221 179 224 Q175 221 180 212Z" fill="#7DD3FC" opacity=".9" />
                </g>
              )}

              {isFunny && (
                <g className="jb-funny-eyes">
                  <g className="jb-eye-left">
                    <ellipse cx="195" cy="188" rx="16.5" ry="23" fill={fillUrl('eye')} />
                    <ellipse cx="191" cy="181" rx="6.2" ry="7.8" fill="#fff" />
                    <circle cx="201" cy="197" r="3" fill="#D4CFD5" opacity=".9" />
                  </g>
                  <path d="M270 192 Q285 175 300 192" fill="none" stroke="#24262D" strokeWidth="5.6" strokeLinecap="round" />
                  <path d="M180 162 Q195 152 210 160" fill="none" stroke="#24262D" strokeWidth="4.2" strokeLinecap="round" />
                  <path d="M272 164 Q286 171 300 165" fill="none" stroke="#24262D" strokeWidth="4.2" strokeLinecap="round" />
                </g>
              )}

              {isOuch && (
                <g className="jb-ouch-eyes" fill="none" stroke="#24262D" strokeWidth="5.4" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M181 178 L207 190 L181 202" />
                  <path d="M299 178 L273 190 L299 202" />
                </g>
              )}

              {isLaugh && (
                <g className="jb-laugh-eyes" fill="none" stroke="#24262D" strokeWidth="5.4" strokeLinecap="round">
                  <path d="M181 196 Q195 174 209 196" />
                  <path d="M271 196 Q285 174 299 196" />
                </g>
              )}

              {isDizzy && (
                <g className="jb-dizzy-eyes" fill="none" stroke="#24262D" strokeWidth="4.4" strokeLinecap="round">
                  <g className="jb-spiral-left">
                    <path d="M195 190 m-1,0 a2,2 0 1,0 4,0 a6,6 0 1,0 -12,0 a11,11 0 1,0 22,0 a16,16 0 1,0 -32,0" />
                  </g>
                  <g className="jb-spiral-right">
                    <path d="M285 190 m-1,0 a2,2 0 1,0 4,0 a6,6 0 1,0 -12,0 a11,11 0 1,0 22,0 a16,16 0 1,0 -32,0" />
                  </g>
                </g>
              )}

              {isFainted && (
                <g className="jb-ko-eyes" fill="none" stroke="#24262D" strokeWidth="5.6" strokeLinecap="round">
                  <path d="M182 177 L208 203 M208 177 L182 203" />
                  <path d="M272 177 L298 203 M298 177 L272 203" />
                </g>
              )}

              {isSleep && (
                <g className="jb-sleep-eyes" fill="none" stroke="#35313A" strokeWidth="4.8">
                  <path d="M181 191 Q195 204 209 191 M271 191 Q285 204 299 191" />
                </g>
              )}

              <g className="jb-beak">
                <path
                  d={isFainted
                    ? 'M221 212 Q240 202 259 212 Q256 232 240 234 Q224 232 221 212Z'
                    : isExcited || isHappy
                      ? 'M216 209 Q240 192 264 209 Q260 233 240 236 Q220 233 216 209Z'
                      : 'M218 209 Q240 194 262 209 Q260 228 240 232 Q220 228 218 209Z'}
                  fill={fillUrl('orange')}
                  stroke="#5D3B29"
                  strokeWidth="3"
                />
                <path
                  d={isOuch || isDizzy
                    ? 'M223 216 Q231 210 240 216 Q249 222 257 216'
                    : isSleep
                      ? 'M224 212 Q240 219 256 212'
                      : 'M219 210 Q240 222 261 210'}
                  fill="none"
                  stroke="#6C402B"
                  strokeWidth="2.5"
                />
                {(isFainted || isFunny) && (
                  <path
                    d={isFunny
                      ? 'M234 218 Q243 243 255 234 Q259 225 248 217Z'
                      : 'M236 220 Q242 238 252 233 Q257 227 249 219Z'}
                    fill="#F472B6"
                    stroke="#831843"
                    strokeWidth="2.2"
                  />
                )}
                <path d="M227 207 Q240 202 250 207" stroke="#FFE0A3" strokeWidth="3" fill="none" />
              </g>

              <path d="M157 218 l-3 5 M166 220 l-3 5 M314 220 l3 5 M323 218 l3 5" stroke="#EAA78D" strokeWidth="2.4" opacity=".78" />
            </g>

            <g className="jb-hood-front">
              <path d="M112 218 C122 257 168 287 226 290 Q240 290 240 294 Q240 290 254 290 C312 287 358 257 368 218" fill="none" stroke="#6D4928" strokeWidth="9" />
              <path d="M112 218 C122 257 168 287 226 290 Q240 290 240 294 Q240 290 254 290 C312 287 358 257 368 218" fill="none" stroke={costume.hoodRim} strokeWidth="5.5" />
            </g>

            {showHeadphones && (
              <g className="jb-headphones">
                <path d="M121 166 Q113 61 240 57 Q367 61 359 166" fill="none" stroke="#252630" strokeWidth="19" />
                <path d="M121 157 Q120 70 240 66 Q360 70 359 157" fill="none" stroke="#7C818B" strokeWidth="4" />
                <rect x="90" y="154" width="38" height="69" rx="16" fill={fillUrl('headset')} stroke="#23252E" strokeWidth="4" />
                <rect x="352" y="154" width="38" height="69" rx="16" fill={fillUrl('headset')} stroke="#23252E" strokeWidth="4" />
                <rect className="jb-headphone-led" x="98" y="167" width="9" height="40" rx="4.5" fill={costume.headphoneAccent} />
                <rect className="jb-headphone-led" x="373" y="167" width="9" height="40" rx="4.5" fill={costume.headphoneAccent} />
              </g>
            )}
          </g>

          <g className="jb-drawstrings">
            <path d="M221 286 Q212 305 215 325 M259 286 Q268 305 265 325" fill="none" stroke="#654522" strokeWidth="4.5" />
            <path d="M221 286 Q212 305 215 325 M259 286 Q268 305 265 325" fill="none" stroke={costume.drawstringHighlight} strokeWidth="2.5" />
            <path d="M215 326 L216 331 M265 326 L264 331" stroke="#60412A" strokeWidth="4.5" />
          </g>

          {isSearching && (
            <g className="jb-magnifying-glass">
              {/* Handle gripped in right flipper */}
              <path d="M352 296 L402 356" stroke="#4B3325" strokeWidth="22" strokeLinecap="round" />
              <path d="M352 296 L402 356" stroke="#D97706" strokeWidth="14" strokeLinecap="round" />
              <path d="M358 303 L396 349" stroke="#FCD34D" strokeWidth="4" strokeLinecap="round" opacity=".75" />
              {/* Brass ferrule collar */}
              <path d="M342 284 L356 300" stroke="#3F3F46" strokeWidth="18" strokeLinecap="round" />
              <path d="M342 284 L356 300" stroke="#FBBF24" strokeWidth="11" strokeLinecap="round" />
              {/* Lens ring + translucent glass */}
              <circle cx="316" cy="248" r="50" fill={fillUrl('lens')} stroke="#27272A" strokeWidth="13" />
              <circle cx="316" cy="248" r="50" fill="none" stroke="#FDE047" strokeWidth="5.5" />
              <circle cx="316" cy="248" r="41" fill="none" stroke="#E0F2FE" strokeWidth="2.2" opacity=".72" />
              {/* Specular curved glass glints */}
              <g className="jb-glass-glint">
                <path d="M289 235 Q297 215 320 212" fill="none" stroke="#FFFFFF" strokeWidth="8" strokeLinecap="round" opacity=".9" />
                <circle cx="337" cy="222" r="5" fill="#FFFFFF" opacity=".88" />
                <path d="M294 268 Q305 280 326 280" fill="none" stroke="#FFFFFF" strokeWidth="3.5" strokeLinecap="round" opacity=".55" />
              </g>
            </g>
          )}
        </g>
      </svg>

      {isSleep && state === 'sleep' && (
        <span className="jb-zzz" aria-hidden="true">z</span>
      )}
      {isVibeAny && (
        <>
          <span className="jb-note" aria-hidden="true">♪</span>
          <span className="jb-note jb-note-alt" aria-hidden="true">♫</span>
          {(state === 'vibe' || state === 'vibe_dj' || state === 'vibe_wave') && (
            <span className="jb-vibe-eq" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
          )}
        </>
      )}
      {isThinking && (
        <span className="jb-think-dots" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
      )}
      {isDizzy && (
        <span className="jb-dizzy-stars" aria-hidden="true">
          <b className="jb-dstar jb-dstar-1">★</b>
          <b className="jb-dstar jb-dstar-2">✦</b>
          <b className="jb-dstar jb-dstar-3">★</b>
        </span>
      )}
      {isFainted && (
        <span className="jb-ko-stars" aria-hidden="true">
          <b className="jb-kstar jb-kstar-1">✦</b>
          <b className="jb-kstar jb-kstar-2">★</b>
        </span>
      )}
      {isOuch && (
        <span className="jb-ouch-mark" aria-hidden="true">!</span>
      )}
      {isInnocent && state === 'innocent' && (
        <span className="jb-innocent-sparkle" aria-hidden="true">✦</span>
      )}
      {state === 'peek_behind' && (
        <span className="jb-peek-curious" aria-hidden="true">?</span>
      )}
      {state === 'climb_caught' && (
        <span className="jb-ouch-mark" aria-hidden="true">!</span>
      )}
      {state === 'funny' && (
        <span className="jb-funny-note" aria-hidden="true">~</span>
      )}
      {isLove && (
        <span className="jb-love-hearts" aria-hidden="true">
          <b className="jb-lh jb-lh-1">♥</b>
          <b className="jb-lh jb-lh-2">♥</b>
        </span>
      )}
      {isMiss && (
        <span className="jb-miss-hearts" aria-hidden="true">♥</span>
      )}
      {isSearching && (
        <span className="jb-search-sparkle" aria-hidden="true">✦</span>
      )}
      {isGuiding && (
        <span className="jb-guide-dot" aria-hidden="true" />
      )}
      {isSecretHush && (
        <span className="jb-secret-lock" aria-hidden="true">
          <svg viewBox="0 0 16 16" width="11" height="11" fill="none">
            <path d="M5 7V5.2a3 3 0 0 1 6 0V7" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
            <rect x="3.2" y="7" width="9.6" height="6.8" rx="2" fill="currentColor" />
            <circle cx="8" cy="10.4" r="1" fill="#171204" />
          </svg>
        </span>
      )}
    </span>
  )
}

export default memo(JdlxBuddySvg)
