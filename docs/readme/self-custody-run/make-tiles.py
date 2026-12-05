from PIL import Image, ImageFilter, ImageDraw, ImageFont
P='/home/box/agent-data/agents/2da4ba1f-6d62-4130-94f2-ac4f06228817/attachments/'
FD='fonts/'
def blur(im,box,r=9):
    reg=im.crop(box).filter(ImageFilter.GaussianBlur(r)); im.paste(reg,box[:2]); return im
def phone(f,y=270):  # same crop as the earlier tiles: status bar and browser address bar (one-time link) removed
    return Image.open(P+f).convert('RGB').crop((0,y,1080,y+1760))

def phone_cut(f,ybot,y=270):
    # keep rows y..ybot only (drops the Android screenshot thumbnail and toolbar below the card); the rest is page background
    im=Image.open(P+f).convert('RGB'); bg=im.getpixel((12,ybot-30)); out=Image.new('RGB',(1080,1760),bg); out.paste(im.crop((0,y,1080,ybot)),(0,0)); return out

BOXP='/cursor/stores/user/grok-bot/agents/2da4ba1f-6d62-4130-94f2-ac4f06228817/assets/74fec5c47a7d65765dc7b89ac5b67ccf28459d6091c955aa5f69950c2d58bcc7.png'
bx=Image.open(BOXP).convert('RGB'); bx=blur(bx,(525,0,1200,372),14); bx=blur(bx,(600,462,742,490),8); bx=bx.crop((525,384,1200,866))
T='https://ccdexplorer.io/testnet/transaction/'
tiles=[
 ('PHONE',phone('34fae7e0e2684b724c38a57f201cd808578b24dc6165af188304000fddbfb688.jpg'),'One-time nonce word arrives on the phone','accept','22d6f6200bba09bb1e9ee2306adc8ba3e13372ea888de386a2beda1e195d4986'),
 ('PHONE',phone_cut('185a0994e7fe51a31163f248b3501c8526d2f6c5a837dfcaa7bd86642fce32ce.jpg',1592),'Live photo of the word on paper, signed on the spot','photo sha256','8ee2583792d4200a236d303190d1c43942881eaf649b3e38ba14fe0fa5a020f7'),
 ('PHONE',phone('8d8c51e42efdff92c581a249a0ea749640e4ef474ad28c4d5b440da4ccbd3da0.jpg'),'Paid on the phone: released, receipt anchored, 1722 checked','anchor','e8e33d8891d2f8a6293a2455ba1dbdd328dd6fe1c48c83e214183cc44089ae16'),
 ('WORKER WALLET',bx,'Paid: 1.0 EUDemo to a worker holding 0 CCD','release','baaad5be9ed8ab2d814b99f5d01cb6f317e9d3e88970203199590d85594c6310'),
]
BG=(17,16,13); CARD=(27,26,21); LINE=(52,50,42); INK=(237,230,214); MUTED=(160,154,140); LIME=(215,242,90)
f_num=ImageFont.truetype(FD+'archivo-display.ttf',30); f_tag=ImageFont.truetype(FD+'plex-500.ttf',15)
f_cap=ImageFont.truetype(FD+'hanken-500.ttf',20); f_hash=ImageFont.truetype(FD+'plex-500.ttf',16)
f_title=ImageFont.truetype(FD+'archivo-display.ttf',60); f_sub=ImageFont.truetype(FD+'hanken-500.ttf',24)
IW,IH=330,538; CW=IW+30; CH=64+IH+104
G=28
def fit(im,iw):
    s=max(iw/im.width,IH/im.height); im=im.resize((round(im.width*s),round(im.height*s)),Image.LANCZOS)
    x=(im.width-iw)//2; y=0; return im.crop((x,y,x+iw,y+IH))
def wrap(d,text,font,w):
    out=[];cur=''
    for word in text.split():
        t=(cur+' '+word).strip()
        if d.textlength(t,font=font)<=w: cur=t
        else: out.append(cur);cur=word
    out.append(cur);return out
def card(i,t):
    tag,im,cap,lab,hx=t
    wide=im.width/im.height>0.7; CW=(2*(IW+30)+G) if wide else IW+30; iw=CW-30
    c=Image.new('RGB',(CW,CH),BG); d=ImageDraw.Draw(c)
    d.rounded_rectangle((0,0,CW-1,CH-1),18,fill=CARD,outline=LINE,width=2)
    d.ellipse((15,14,55,54),fill=LIME); n=f'{i:02d}'; d.text((35,34),n,font=ImageFont.truetype(FD+'archivo-display.ttf',19),fill=BG,anchor='mm')
    col=LIME if tag=='PHONE' else INK
    tw=d.textlength(tag,font=f_tag); d.rounded_rectangle((CW-15-tw-22,20,CW-15,48),14,outline=col,width=2); d.text((CW-15-tw-11,34),tag,font=f_tag,fill=col,anchor='lm')
    img=fit(im,iw); m=Image.new('L',(iw,IH),0); ImageDraw.Draw(m).rounded_rectangle((0,0,iw-1,IH-1),12,fill=255); c.paste(img,(15,64),m)
    d.rounded_rectangle((15,64,15+iw-1,64+IH-1),12,outline=LINE,width=1)
    y=64+IH+14
    for ln in wrap(d,cap,f_cap,iw)[:2]: d.text((15,y),ln,font=f_cap,fill=INK); y+=26
    short=hx if hx.startswith('T-') else hx[:8]+'…'+hx[-4:]
    d.text((15,CH-30),lab+'  ',font=f_hash,fill=MUTED); lw=d.textlength(lab+'  ',font=f_hash); d.text((15+lw,CH-30),short,font=f_hash,fill=LIME)
    return c
cards=[card(i+1,t) for i,t in enumerate(tiles)]
for i,c in enumerate(cards): c.save(f'sc-tiles/tile-{i+1:02d}.jpg',quality=86,optimize=True,progressive=True)
COLS=5; ROWS=1; W=COLS*CW+(COLS+1)*G; HEAD=170; H=HEAD+ROWS*CH+(ROWS+1)*G+40
b=Image.new('RGB',(W,H),BG); d=ImageDraw.Draw(b)
for x in range(0,W,24):
    for y in range(0,H,24): d.point((x,y),fill=(34,33,27))
d.text((G+4,40),'Self-custody run, end to end',font=f_title,fill=INK)
d.text((G+6,118),'Task T-35c9f4f4d8 · Concordium testnet · worker keys made in the worker browser · photo from the owner\'s phone',font=f_sub,fill=MUTED)
# rings mark
cx,cy=W-G-60,88
for r,wd in [(46,5),(34,5),(22,5)]: d.ellipse((cx-r,cy-r,cx+r,cy+r),outline=LIME,width=wd)
d.ellipse((cx-8,cy-8,cx+8,cy+8),fill=LIME)
slot=0
for c in cards:
    r,cc=divmod(slot,COLS); b.paste(c,(G+cc*(CW+G),HEAD+G+r*(CH+G))); slot+=2 if c.width>CW else 1
d.text((G+4,H-46),'Blurred: map and escrow address line. Status bars and the one-time link are cropped out. Every hash links on the README.',font=f_hash,fill=MUTED)
b.save('sc-tiles/self-custody-storyboard.jpg',quality=86,optimize=True,progressive=True)
print(b.size)
