const common = `#version 300 es
precision highp float;
uniform vec2 res;
uniform vec3 earth, moon;
uniform float time, dpi;
const float pi=3.141592653589793;
mat2 turn(float a){float s=sin(a),c=cos(a);return mat2(c,s,-s,c);}
`;
const sampling = `
vec4 equirect(sampler2D tex,vec2 uv,float bias){
  vec2 dx=dFdx(uv),dy=dFdy(uv);
  dx.x-=round(dx.x);dy.x-=round(dy.x);
  return textureGrad(tex,uv,dx*exp2(bias),dy*exp2(bias));
}

`;
export const vertex =
  common +
  `
void main() {
  vec2 corner=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
  gl_Position=vec4(corner*2.-1.,0.,1.);
}`;
export const starlight =
  common +
  `
in vec3 light;
in float lum,radius;
out vec4 frag;
void main(){
  vec2 q=(gl_PointCoord-.5)*max(2.,ceil(radius*18.))/max(.3,radius);
  float d=dot(q,q);
  float core=exp(-2.15*d);
  float glow=exp(-.083*d)*.102+exp(-.43*d)*.185;
  float bloom=smoothstep(.43,1.1,lum);
  float diffraction=exp(-abs(q.x*q.y)*3.6)*exp(-d*.042)*.065*bloom;
  frag=vec4(light*(core*1.18+glow*bloom+diffraction)*lum*.72,1.);
}`;
export const planets =
  common +
  sampling +
  `
uniform sampler2D surface, lights, clouds, lunar;
uniform int front;
out vec4 frag;
uniform vec3 sun,moonLight,earthAxes,moonAxes;
const vec3 look=vec3(0,0,1);
vec2 sphereUV(vec3 n, float angle, float tilt, float pitch){
  n.xy=turn(tilt)*n.xy;
  n.yz=turn(-pitch)*n.yz;
  return vec2(.5+angle+atan(n.x,n.z)*.15915494,.5-asin(clamp(n.y,-1.,1.))*.31830989);
}
vec3 normalAt(vec2 p){return normalize(vec3(p,sqrt(max(0.,1.-dot(p,p)))));}
float cover(float d,float r){return 1.-smoothstep(1.-.68/r,1.+.68/r,d);}
vec3 terrestrial(vec2 pos) {
  vec3 n=normalAt(pos);
  float facing=dot(n,sun), daylight=smoothstep(-.115,.22,facing);
  float radius=length(pos);
  vec2 uv=sphereUV(n,earthAxes.x,earthAxes.y,earthAxes.z);
  vec3 albedo=equirect(surface,uv,-.38).rgb;
  vec3 lamps=equirect(lights,uv,-.32).rgb;
  float water=smoothstep(.012,.069,albedo.b-albedo.r);
  float luma=dot(albedo,vec3(.26,.57,.17));
  vec3 sea=vec3(.014,.085,.20)+vec3(.045,.64,1.18)*albedo.b;
  vec3 land=mix(albedo,vec3(luma),.32)*vec3(.86,.94,1.04)+vec3(.012,.028,.061);
  vec3 base=mix(land,sea,water);
  float shade=pow(max(0.,facing),.58);
  float low=smoothstep(-.18,.42,facing);
  float highlight=clamp(dot(n,normalize(sun+look)),0.,1.);
  vec3 glint=vec3(.93,.89,.79)*water*(pow(highlight,50.)*.21+pow(highlight,225.)*.36);
  vec3 cn=normalAt(pos*.9965);
  vec2 cuv=sphereUV(cn,earthAxes.x-.011-time/1310.,earthAxes.y,earthAxes.z);
  float cloud=equirect(clouds,cuv,-.37).r;
  float shadow=equirect(clouds,cuv+vec2(.0018*sun.x,-.0026*sun.y),0.).r;
  float ridge=equirect(clouds,cuv+vec2(.00045,-.00068),0.).r;
  cloud=clamp(pow(cloud,1.31)*.98+(cloud-ridge)*.26,0.,1.);
  vec3 waterSky=mix(base*(1.-.29*shadow)+glint,vec3(.925,.954,.997)*(1.+.32*(cloud-ridge)),cloud);
  vec3 lit=waterSky*(.24*low+.95*shade);
  lit*=mix(vec3(1.,.56,.31),vec3(1.),smoothstep(-.075,.24,facing));
  vec3 dark=vec3(.006,.014,.034)+base*vec3(.04,.05,.079)+cloud*vec3(.019,.033,.056);
  float city=max(0.,lamps.r-.31*lamps.b-.049);
  vec3 gold=mix(vec3(1.,.48,.137),vec3(1.,.887,.652),smoothstep(.05,.8,city));
  dark+=gold*pow(city,.85)*1.65*(1.-cloud*.68);
  vec3 col=mix(dark,lit,daylight);
  float fres=pow(1.-n.z,2.45);
  float side=dot(normalize(pos+vec2(.00001)),sun.xy)+sun.z*.18;
  float atmo=smoothstep(-.36,.8,side);
  col+=vec3(.027,.11,.242)*pow(1.-n.z,1.2)*low;
  col+=vec3(.10,.36,.84)*fres*(.036+.73*atmo);
  col+=vec3(.30,.64,.90)*exp(-abs(1.-radius)*91.)*(.024+atmo*.58);
  col+=vec3(.56,.76,.91)*exp(-abs(1.-radius)*365.)*atmo;
  col+=vec3(.016,.028,.057)*daylight;
  return col;
}
vec3 satellite(vec2 p){
  vec3 n=normalAt(p);
  vec2 uv=sphereUV(n,moonAxes.x,moonAxes.y,moonAxes.z);
  float a=equirect(lunar,uv,-.6).r;
  float b=equirect(lunar,uv+vec2(.002,-.003),-.5).r;
  float rough=clamp((a-b)*2.7,-.32,.32);
  float nl=dot(n,moonLight)+rough;
  float k=max(0.,nl);
  float mineral=clamp((a-.46)*1.53+.284,.03,1.);
  vec3 d=vec3(.02,.035,.065)*(.50+mineral)+vec3(.026,.029,.042)*mineral;
  vec3 l=vec3(1.01,.999,.967)*mineral*(.44*pow(k,.68)+.87*k/(k+n.z+.06));
  return d+l+vec3(.033,.048,.081)*pow(1.-n.z,3.);
}
void layer(inout vec4 col,vec3 rgb,float alpha){
  col=vec4(mix(col.rgb,rgb,alpha),alpha+col.w*(1.-alpha));
}
void main() {
  vec2 p=gl_FragCoord.xy;
  vec2 e=(p-earth.xy)/earth.z;
  float de=length(e);
  vec2 m=(p-moon.xy)/moon.z;
  float dm=length(m);
  if(de>1.58 && dm>1.05)discard;
  vec4 col=vec4(0.);
  if(dm<1.04 && front==0) layer(col,satellite(m),cover(dm,moon.z));
  float level=smoothstep(-.58,.98,dot(e,sun.xy)/max(.01,de));
  float edge=max(0.,de-1.);
  if(de>0.98){
    vec3 halo=vec3(.064,.219,.548)*exp(-edge*36.)+vec3(.215,.505,.96)*exp(-edge*124.);
    halo+=vec3(.052,.135,.285)*exp(-edge*7.2);
    halo*=.055+level*.945;
    col.rgb+=halo;
    col.a+=min(1.-col.a,halo.b*.46);
  }
  if(de<1.02)layer(col,terrestrial(e),cover(de,earth.z));
  if(dm<1.04 && front==1)layer(col,satellite(m),cover(dm,moon.z));
  frag=col;
}`;

export const backdrop =
  common +
  sampling +
  `
out vec4 frag;
uniform sampler2D galaxy;
uniform mat3 galCam;
uniform float focal;
void main(){
  vec2 p=gl_FragCoord.xy/res;
  vec2 v=(gl_FragCoord.xy-earth.xy)/(2.*focal);
  float r2=dot(v,v);
  vec3 dir=vec3(v*2.,r2-1.)/(1.+r2);
  vec3 gal=galCam*dir;
  vec2 uv=vec2(.5-atan(gal.y,gal.x)/(pi*2.),.5-asin(clamp(gal.z,-1.,1.))/pi);
  vec3 g=equirect(galaxy,uv,-.58).rgb;
  float gray=dot(g,vec3(.27,.58,.15));
  vec3 dust=mix(g,vec3(gray),.37)*vec3(.64,.711,.9);
  float density=.245+.19*pow(gray,3.);
  vec3 sky=vec3(.004,.008,.020)+vec3(.006,.012,.032)*exp(-1.38*dot(v,v));
  sky+=pow(max(dust,vec3(0)),vec3(1.32))*density;
  sky+=vec3(.009,.015,.029)*exp(-4.*length(p-vec2(.78,.62)));
  float grain=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5;
  frag=vec4(sky+grain*.0036,1.);
}`;
export const stellarVertex =
  common +
  `
layout(location=0) in vec4 source;
layout(location=1) in vec2 type;
uniform mat3 cam;
uniform float focal;
out vec3 light;
out float radius;
out float lum;
void main(){
  float phi=source.x*2.*pi;
  float z=source.y*2.-1.;
  float r=sqrt(max(0.,1.-z*z));
  vec3 dir=vec3(cos(phi)*r,sin(phi)*r,z)*cam;
  vec2 p=(earth.xy+dir.xy*(2.*focal/max(.001,1.-dir.z)))/res;
  gl_Position=vec4(p*2.-1.,dir.z>.998?2.:.2,1.);
  lum=source.w*(.94+.06*sin(.75*time+type.y*19.))*(1.-.22*smoothstep(.56,1.,p.x));
  light=mix(vec3(.54,.73,1.),vec3(.91,.95,1.),smoothstep(.0,.72,type.x));
  light=mix(light,vec3(1.,.815,.64),smoothstep(.79,1.,type.x));
  radius=source.z*dpi;
  gl_PointSize=ceil(max(2.,radius*18.));
}`;
// Only visible bodies are rasterized, farthest to nearest. Sizes are increased to reveal surface features.
export const farFragment =
  common +
  `
uniform int id;
uniform vec3 body,lit,pole;
out vec4 frag;
vec4 disk(vec2 p){
  float a=1.-smoothstep(1.-.72/body.z,1.+.72/body.z,length(p));
  vec3 normal=normalize(vec3(p,sqrt(max(0.,1.-dot(p,p)))));
  float lat=dot(normal,pole);
  float lambert=max(0.,dot(normal,lit));
  float d=pow(lambert,.58);
  float band=sin(lat*37.)+.48*cos(lat*81.)+.42*sin(lat*103.);
  vec3 albedo=vec3(.59,.55,.51);
  if(id==2)albedo=vec3(.986,.90,.71)*(.946+.023*band);
  if(id==3){
    albedo=vec3(.93,.46,.247)*(.846+.081*band+.06*sin(p.x*11.+time*.044));
    if(abs(lat)>.86)albedo=vec3(.884,.816,.72);
  }
  if(id==4){
    float u=lat+.009*sin(p.x*9.+time*.16);
    float bands=smoothstep(.02,.055,abs(abs(u)-.26));
    albedo=mix(vec3(.695,.43,.289),vec3(.94,.834,.693),bands)*(.94+.061*band);
    float red=length(vec2((p.x+.49*sin(time*.13))*.59,(u+.36)*1.36));
    albedo=mix(albedo,vec3(.796,.345,.171),.7*(1.-smoothstep(.043,.127,red)));
  }
  if(id==5)albedo=vec3(.952,.827,.641)*(.947+.03*band-.042*cos(lat*9.));
  if(id==6)albedo=vec3(.47,.865,.921)*(.94+.014*band);
  if(id==7)albedo=vec3(.315,.507,.936)*(.94+.024*band);
  vec3 col=albedo*(.052+.901*d)+vec3(.015,.019,.032);
  col+=vec3(.055,.076,.12)*pow(1.-normal.z,1.45);
  if(id!=5)return vec4(col*a,a);
  float angle=atan(pole.x,pole.y);
  vec2 q=turn(angle)*p;
  float opening=sign(pole.z+.000001)*max(.091,abs(pole.z));
  float zPlane=-q.y*sqrt(1.-opening*opening)/opening;
  float r=length(vec2(q.x,q.y/opening));
  float rings=smoothstep(1.14,1.41,r)*(1.-smoothstep(2.17,2.31,r));
  float gap=(r-1.93)*14.;
  rings*=.72+.10*cos(r*19.)+.075*sin(r*44.)-.51*exp(-gap*gap);
  vec3 ringPoint=vec3(p,zPlane);
  float shadow=dot(ringPoint,lit)>0.?1.:smoothstep(.90,1.08,length(cross(ringPoint,lit)));
  vec3 ice=mix(vec3(.076,.064,.08),vec3(.92,.81,.651),shadow);
  float mask=rings*(1.-a*step(zPlane,normal.z));
  return vec4(mix(col*a,ice,mask),a+(1.-a)*mask);
}
void main(){
  vec2 p=(gl_FragCoord.xy-body.xy)/body.z;
  float d=length(p);
  if(id==0){
    float s=max(0.,d-.87);
    vec3 glow=vec3(1.,.784,.507)*(.51*exp(-2.65*s)+.123*exp(-.66*s)+.041*exp(-.29*s));
    glow+=vec3(1.,.742,.506)*exp(-abs(p.y)*8.-abs(p.x)*.45)*.082;
    float a=1.-smoothstep(.85,1.05,d);
    frag=vec4(mix(glow,vec3(1.,.985,.902),a),a);
  }else{
    float delta=.265/body.z;
    vec2 q=vec2(delta,.51*delta), b=vec2(-q.y,q.x);
    frag=.25*(disk(p+q)+disk(p-q)+disk(p+b)+disk(p-b));
  }
}`;
// Bend the live sky at the rounded glass edge. Diffusion and the two fine highlights sit above this layer.
export const glassFragment =
  common +
  `
uniform sampler2D sceneTex;
uniform vec4 panel;
uniform float rounding;
uniform float strength;
uniform vec2 cursor;
out vec4 frag;
void main(){
  vec2 point=gl_FragCoord.xy, uv=point/res;
  vec3 base=texture(sceneTex,uv).rgb;
  if(strength>.0){
    vec2 v=point-panel.xy;
    vec2 q=abs(v)-panel.zw+rounding;
    float edge=rounding-length(max(q,0.))-min(max(q.x,q.y),0.);
    if(edge>=0.){
      float x=edge/dpi;
      vec2 delta=max(q,vec2(0.));
      vec2 normal=sign(v)*(length(delta)<.001 ? (q.x>q.y?vec2(1.,0.):vec2(0.,1.)) : normalize(delta));
      float lip=exp(-x*.22);
      float bend=(16.*lip+6.5*exp(-x*.048))*dpi;
      vec2 at=uv+(-normal*bend+.012*v+cursor*dpi*1.5)/res;
      vec2 split=normal*(.84*lip*dpi)/res;
      vec3 refractSky=vec3(texture(sceneTex,at+split).r,texture(sceneTex,at).g,texture(sceneTex,at-split).b);
      float key=abs(dot(normal,normalize(vec2(-.65,.78)+cursor*.24)));
      float peak=max(refractSky.r,max(refractSky.g,refractSky.b));
      float shoulder=.136+.10*(1.-exp(-max(0.,peak-.136)*8.));
      float gain=min(1.,shoulder/max(.001,peak));
      refractSky*=mix(gain,1.,lip*.76);
      float glint=exp(-x*1.24)*(.21+.68*pow(key,3.))+lip*.118*key;
      vec3 refracted=refractSky+vec3(.68,.83,1.)*glint;
      base=mix(base,refracted,strength);
    }
  }
  frag=vec4(base,1.);
}`;
