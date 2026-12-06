from PIL import Image, ImageDraw
size = 256
img = Image.new("RGBA",(size,size))
d = ImageDraw.Draw(img)
d.rounded_rectangle((6,6,250,250), radius=54, fill="#202630")
d.rounded_rectangle((11,11,245,245), radius=50, outline="#d25435", width=4)
d.rounded_rectangle((49,77,171,175), radius=23, fill="#ff7355")
d.polygon([(164,105),(209,85),(209,166),(164,146)],fill="#ff7355")
d.ellipse((78,94,146,162),fill="#202630")
d.ellipse((92,108,132,148),fill="#ffb48c")
d.ellipse((108,113,125,130),fill="#fff3e7")
img.save("assets/fire.ico", sizes=[(16,16),(24,24),(32,32),(48,48),(64,64),(128,128),(256,256)])
