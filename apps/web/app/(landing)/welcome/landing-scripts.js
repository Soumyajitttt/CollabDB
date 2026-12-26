/* The page's own scripts, unchanged, one block each. Run once per page load. */
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { SplitText } from "gsap/SplitText";

let started = false;
export function initLanding() {
  if (started) return;
  started = true;
  gsap.registerPlugin(ScrollTrigger, SplitText);
  Object.assign(window, { gsap, ScrollTrigger, SplitText });
  {

const APP_URL = "/login"; // put your deployed app link here
document.querySelectorAll(".app-link").forEach(a => a.href = APP_URL);

const $ = s => document.querySelector(s);
const nav = $("nav"), burger = $(".burger"), menu = $("#menu");
const paint = () => nav.classList.toggle("solid", scrollY > 560);
addEventListener("scroll", paint, {passive:true}); paint();
const openMenu = o => { menu.classList.toggle("open", o); burger.setAttribute("aria-expanded", o); };
burger.onclick = () => openMenu(!menu.classList.contains("open"));
menu.onclick = () => openMenu(false);
const data = [["Book the venue","Arjun","22 Jan","Done"],["Design the poster","Priya","25 Jan","Doing"],["Open registrations","You","27 Jan","To do"],["Invite speakers","Meera","29 Jan","To do"],["Confirm catering","Arjun","30 Jan","Doing"],["Print name badges","Priya","2 Feb","To do"],["Test the projector","You","3 Feb","To do"],["Send reminders","Meera","4 Feb","To do"]];
const next = {"To do":"Doing","Doing":"Done","Done":"To do"};
let online = true, mine = 0;

$("#rows").innerHTML = data.map(([t,o,d,s]) =>
  `<tr><td contenteditable="true" role="textbox" aria-label="Task name" spellcheck="false">${t}</td><td>${o}</td><td class="due">${d}</td><td><button class="tag" data-s="${s}">${s}</button></td></tr>`).join("");

// Text swaps with a small blur-rise; a button's width glides to fit the new label
function swap(label, text, box){
  if(!window.gsap || matchMedia("(prefers-reduced-motion: reduce)").matches){ label.textContent = text; return; }
  const wOld = box && box.getBoundingClientRect().width;
  gsap.killTweensOf(box ? [box, label] : label);
  if(box){ box.style.overflow = "hidden"; box.style.width = wOld + "px"; }
  gsap.to(label, {opacity:0, y:-7, filter:"blur(4px)", duration:.16, ease:"power2.in", onComplete:() => {
    label.textContent = text;
    if(box){
      box.style.width = "auto";
      const wNew = box.getBoundingClientRect().width;
      box.style.width = wOld + "px";
      gsap.to(box, {width:wNew, duration:.5, ease:"power3.inOut", onComplete:() => { box.style.width = box.style.overflow = ""; }});
    }
    gsap.fromTo(label, {opacity:0, y:8, filter:"blur(4px)"}, {opacity:1, y:0, filter:"blur(0px)", duration:.35, ease:"power3.out", delay:.08, clearProps:"opacity,transform,filter"});
  }});
}
$("#state").innerHTML = `<span style="display:inline-block">${$("#state").textContent}</span>`;
const status = text => swap($("#state span"), text);
const setTag = b => { b.dataset.s = b.textContent = next[b.dataset.s]; };
function edited(){
  if(!online) status(`Offline. ${++mine} change${mine>1?"s":""} saved on this device.`);
}
$("#rows").addEventListener("click", e => { if(e.target.matches(".tag")){ setTag(e.target); edited(); } });
$("#rows").addEventListener("focusout", e => {
  if(e.target.isContentEditable && e.target.textContent !== e.target.dataset.old) edited();
});
$("#rows").addEventListener("focusin", e => e.target.dataset.old = e.target.textContent);

$("#net").onclick = () => {
  online = !online;
  swap($("#net span"), online ? "Go offline" : "Reconnect", $("#net"));
  if(online){ status(`Back online. ${mine} of your changes synced, Priya’s merged.`); mine = 0; teammate(); }
  else { status("Offline. Keep editing."); document.querySelector(".peer")?.classList.remove("peer"); }
};

// Every text cell, header and the table title can be edited
const demo = $("#demo");
demo.querySelectorAll("#rows td:nth-child(2), #rows td:nth-child(3), thead th, .bar > :first-child").forEach(el => {
  el.contentEditable = "true"; el.spellcheck = false;
});
demo.querySelectorAll("thead th, .bar > :first-child").forEach(el => {
  el.onfocus = () => el.dataset.old = el.textContent;
  el.onblur = () => { if(el.textContent !== el.dataset.old) edited(); };
  el.onkeydown = e => { if(e.key === "Enter"){ e.preventDefault(); el.blur(); } };
});

function teammate(){
  if(!online) return;
  document.querySelector(".peer")?.classList.remove("peer");
  const tags = document.querySelectorAll(".tag");
  const b = tags[Math.floor(Math.random()*tags.length)];
  b.parentElement.classList.add("peer");
  setTag(b);
}
$("#rows").addEventListener("keydown", e => { if(e.key === "Enter" && e.target.isContentEditable){ e.preventDefault(); e.target.blur(); } });
if(!matchMedia("(prefers-reduced-motion: reduce)").matches)
  setInterval(() => { if(!$("#demo").matches(":hover, :focus-within")) teammate(); }, 3500);
addEventListener("keydown", e => { if(e.key === "Escape" && menu.classList.contains("open")){ openMenu(false); burger.focus(); } });

const versions = [
  ["12 tasks, launch date 5 Feb", ["Book the venue|Done","Design the poster|Doing","Open registrations|To do","Invite speakers|To do","Print name badges|To do"], 7],
  ["10 tasks, launch date 29 Jan", ["Book the venue|Doing","Design the poster|To do","Open registrations|To do","Invite speakers|To do","Print name badges|To do"], 5],
  ["6 tasks, no launch date yet", ["Book the venue|To do","Design the poster|To do","Open registrations|To do","Invite speakers|To do","Pick a date|To do"], 1]
];
function show(i){
  const [title, rows, more] = versions[i];
  $("#preview").innerHTML = `<b>${title}</b>` + rows.map(r => { const [t,st] = r.split("|"); return `<p><span>${t}</span><span>${st}</span></p>`; }).join("") + `<small>+ ${more} more</small>`;
}
show(0);
document.querySelectorAll(".ask details").forEach(d => {
  const q = d.querySelector("summary"); let anim;
  q.addEventListener("click", e => {
    if(matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    e.preventDefault();
    const from = d.offsetHeight, opening = !d.open || d.classList.contains("closing");
    anim?.cancel(); d.style.height = ""; d.open = true; d.classList.toggle("closing", !opening);
    const css = getComputedStyle(d);
    const to = opening ? d.offsetHeight : q.offsetHeight + parseFloat(css.paddingTop) + parseFloat(css.paddingBottom);
    anim = d.animate({height:[from+"px", to+"px"]}, {duration:380, easing:"cubic-bezier(.3,.7,.2,1)"});
    anim.onfinish = () => { d.open = opening; d.classList.remove("closing"); };
  });
});
$("#versions").addEventListener("click", e => {
  const b = e.target.closest("button"); if(!b) return;
  document.querySelectorAll("#versions button").forEach(x => x.setAttribute("aria-pressed", x === b));
  show(+b.dataset.v);
});

if(window.gsap && !matchMedia("(prefers-reduced-motion: reduce)").matches){
  if(window.ScrollTrigger){
    gsap.registerPlugin(ScrollTrigger);
    gsap.fromTo("#demo", {rotateX:16, scale:.94, transformPerspective:1200},
      {rotateX:0, scale:1, ease:"none", scrollTrigger:{trigger:"#demo", start:"top 95%", end:"top 25%", scrub:true}});
  }
}

if(window.gsap && window.ScrollTrigger) gsap.matchMedia().add("(prefers-reduced-motion: no-preference)", () => {
  const all = s => gsap.utils.toArray(s);
  const reveal = (targets, trigger, from) => gsap.from(targets, {opacity:0, duration:.7, ease:"power3.out", stagger:.08, ...from, scrollTrigger:{trigger, start:"top 90%", once:true}});
  gsap.to("#progress", {scaleX:1, ease:"none", scrollTrigger:{start:0, end:"max", scrub:.3}});
  all(".qa").forEach(g => reveal(g.children, g, {y:22}));
  all(".compare .win").forEach((w,i) => reveal(w.children, w, {x: i ? 24 : -24}));

  const off = [];
  const on = (el, type, fn) => { el.addEventListener(type, fn); off.push(() => el.removeEventListener(type, fn)); };
  on($("#rows"), "click", e => { if(e.target.matches(".tag")) gsap.fromTo(e.target, {scale:.8}, {scale:1, duration:.5, ease:"back.out(3)"}); });
  on($("#versions"), "click", () => gsap.fromTo("#preview", {opacity:0, y:12}, {opacity:1, y:0, duration:.4}));
  return () => off.forEach(f => f());
});

  }
  {

// Hero entrance, on load only. No scroll-based fading, so it can't get stuck dim.
if(window.gsap && !matchMedia("(prefers-reduced-motion: reduce)").matches)
  gsap.from(".hero .in", {y:18, autoAlpha:.3, duration:.7, ease:"power2.out", stagger:.08, clearProps:"all"});

  }
  {

// Section headings rise out of a line mask
if(window.SplitText && window.ScrollTrigger && !matchMedia("(prefers-reduced-motion: reduce)").matches){
  gsap.registerPlugin(ScrollTrigger, SplitText);
  gsap.utils.toArray("main h2:not(.seq-h)").forEach(h => SplitText.create(h, {
    type:"lines", mask:"lines", linesClass:"ln", autoSplit:true,
    onSplit: split => gsap.from(split.lines, {yPercent:110, duration:1.2, ease:"power4.out", stagger:.12,
      scrollTrigger:{trigger:h, start:"top 75%", toggleActions:"play none none reverse"}})
  }));
}

  }
  {

// Closing sequence: glow swells, second line sharpens, first blurs away, then dark
if(window.gsap && window.ScrollTrigger && !matchMedia("(prefers-reduced-motion: reduce)").matches){
  gsap.registerPlugin(ScrollTrigger);
  document.querySelector(".seq").classList.add("anim");
  gsap.timeline({defaults:{ease:"none"}, scrollTrigger:{trigger:".seq", start:"top top", end:"bottom bottom", scrub:true, invalidateOnRefresh:false}})
    .fromTo(".glow", {scale:0}, {scale:1, duration:4}, 0)
    .fromTo(".l2", {autoAlpha:.15, filter:"blur(14px)"}, {autoAlpha:1, filter:"blur(0px)", duration:1.5}, 0)
    .set(".stage", {backgroundColor:"#140a05"}, 4.2)
    .to(".l1", {autoAlpha:0, filter:"blur(14px)", duration:1}, 7.5)
    .to(".glow", {scale:.3, duration:2.4}, 5.4)
    .to(".glow", {autoAlpha:0, yPercent:12, duration:1.2}, 7.4)
    .fromTo(".seq-btns", {autoAlpha:0, y:20}, {autoAlpha:1, y:0, duration:1}, 7.8);
}

  }
  {

/* Light Bloom (Originkit), ported from React to plain WebGL */
(()=>{
const f=document.querySelector('footer.big');if(!f)return;
const c=document.createElement('canvas');c.id='bloom';c.setAttribute('aria-hidden','true');
const gl=c.getContext('webgl',{antialias:false,alpha:false});if(!gl)return; // CSS gradient stays as fallback
const fs=`precision highp float;
uniform vec2 r;uniform float t,ox,lift;
float h(float x){return fract(sin(x*127.1)*43758.5453);}
float n(float x){float i=floor(x),f=fract(x);f=f*f*(3.-2.*f);return mix(h(i),h(i+1.),f);}
void main(){
vec2 uv=gl_FragCoord.xy/r;float a=r.x/r.y,depth=mix(.05,1.2,.72);
float d=length(vec2((uv.x-ox)*a,uv.y+depth));
float k=mix(9.,1.4,.62)/(1.+.06*sin(t*.35));
float g=clamp(exp(-d*k)/exp(-depth*k),0.,1.);
float x=uv.x*17.,q=t*.79,s=n(x+q)*.6+n(x*2.17-q*.8)*.4;
g*=mix(1.,.45+1.25*s,.5*smoothstep(0.,.35,uv.y));
g=clamp(g*.85*(1.+lift*.12),0.,1.);
vec3 col=mix(vec3(.078,.039,.02),vec3(.761,.255,.047),smoothstep(0.,.68,g)); /* #140a05 to #c2410c */
col=mix(col,vec3(1.,.604,.322),smoothstep(.58,.99,g)); /* #ff9a52 */
float z=fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453);
col+=(z-.5)*(.12*.06+1.5/255.);
col=mix(col,vec3(.078,.039,.02),smoothstep(.45,.8,uv.y)); /* top is flat #140a05, so no seam */
gl_FragColor=vec4(col,1.);}`;
const p=gl.createProgram();
for(const [type,src] of [[gl.VERTEX_SHADER,'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}'],[gl.FRAGMENT_SHADER,fs]]){
const o=gl.createShader(type);gl.shaderSource(o,src);gl.compileShader(o);gl.attachShader(p,o);}
gl.linkProgram(p);if(!gl.getProgramParameter(p,gl.LINK_STATUS))return;
gl.useProgram(p);
gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);
const U=k=>gl.getUniformLocation(p,k),ur=U('r'),ut=U('t'),uo=U('ox'),ul=U('lift');
f.prepend(c);
const still=matchMedia('(prefers-reduced-motion: reduce)').matches;
let x=.5,tx=.5,on=0,ton=0,clock=0,last=0,raf=0;
const draw=now=>{
const dt=Math.min(.05,(now-last)/1000||0);last=now;
if(!still)clock=(clock+dt*2)%3600;
const dpr=Math.min(devicePixelRatio||1,2),w=Math.round(c.clientWidth*dpr),h=Math.round(c.clientHeight*dpr);
if(c.width!==w||c.height!==h){c.width=w;c.height=h;gl.viewport(0,0,w,h);}
x+=(tx-x)*(1-Math.exp(-8*dt));on+=(ton-on)*(1-Math.exp(-5*dt));
gl.uniform2f(ur,w,h);gl.uniform1f(ut,clock);gl.uniform1f(uo,.5+(x-.5)*on);gl.uniform1f(ul,1.14*on);
gl.drawArrays(gl.TRIANGLES,0,3);
if(!still)raf=requestAnimationFrame(draw);
};
if(!still){
f.addEventListener('pointermove',e=>{const b=f.getBoundingClientRect();tx=(e.clientX-b.left)/b.width;ton=1;});
f.addEventListener('pointerleave',()=>ton=0);
}
new IntersectionObserver(([e])=>{cancelAnimationFrame(raf);if(e.isIntersecting){last=performance.now();raf=requestAnimationFrame(draw);}}).observe(f);
if(still)addEventListener('resize',()=>requestAnimationFrame(draw));
})();

  }
  {

// Page height changes (FAQ, fonts, demo) move the scroll positions, so recalculate them
if(window.ScrollTrigger && window.ResizeObserver){
  let timer;
  new ResizeObserver(() => { clearTimeout(timer); timer = setTimeout(() => ScrollTrigger.refresh(), 150); }).observe(document.body);
}

  }
  {

// Cards tilt a little towards the mouse
if(matchMedia("(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)").matches)
  document.querySelectorAll(".art").forEach(art => {
    const card = art.querySelector(".win.card"); if(!card) return;
    art.addEventListener("pointermove", e => {
      const b = art.getBoundingClientRect();
      const x = (e.clientX - b.left) / b.width - .5, y = (e.clientY - b.top) / b.height - .5;
      card.style.transform = `perspective(900px) rotateX(${-y*9}deg) rotateY(${x*9}deg)`;
    });
    art.addEventListener("pointerleave", () => card.style.transform = "");
  });

  }
}
