package main

import (
	"bytes"
	"errors"
	"image"
	"image/color"
	"image/draw"
	"image/png"
)

// Page is a whole 8.5 x 11 sheet in the shape Windows' printing calls take directly, rows padded to 4 bytes.
// A page with no color in it is one bit per dot (1 = black): sharp, black toner only, a small spool file.
// Anything else is blue-green-red, a byte each.
type Page struct {
	W, H, Stride int
	Color        bool
	Bits         []byte
}

func decodePage(b []byte) (*Page, error) {
	c, err := png.DecodeConfig(bytes.NewReader(b))
	if err != nil {
		return nil, errors.New("the page isn't a picture")
	}
	// Letter shape, and nothing big enough to choke the PC.
	if c.Width < 400 || c.Width > 5100 || c.Height > 6600 || c.Height*17 < c.Width*21 || c.Height*17 > c.Width*23 {
		return nil, errors.New("the page isn't letter size")
	}
	img, err := png.Decode(bytes.NewReader(b))
	if err != nil {
		return nil, errors.New("the page is damaged")
	}
	full := image.NewRGBA(image.Rect(0, 0, c.Width, c.Height))
	draw.Draw(full, full.Rect, image.NewUniform(color.White), image.Point{}, draw.Src)
	draw.Draw(full, full.Rect, img, img.Bounds().Min, draw.Over)
	if colorful(full) {
		p := &Page{W: c.Width, H: c.Height, Stride: (c.Width*3 + 3) / 4 * 4, Color: true}
		p.Bits = make([]byte, p.Stride*p.H)
		for y := 0; y < p.H; y++ {
			in, out := full.Pix[y*full.Stride:], p.Bits[y*p.Stride:]
			for x := 0; x < p.W; x++ {
				out[x*3], out[x*3+1], out[x*3+2] = in[x*4+2], in[x*4+1], in[x*4]
			}
		}
		return p, nil
	}
	g := image.NewGray(full.Rect)
	draw.Draw(g, g.Rect, full, image.Point{}, draw.Src)
	p := &Page{W: c.Width, H: c.Height, Stride: (c.Width + 31) / 32 * 4}
	p.Bits = make([]byte, p.Stride*p.H)
	for y := 0; y < p.H; y++ {
		row, out := g.Pix[y*g.Stride:], p.Bits[y*p.Stride:]
		for x := 0; x < p.W; x++ {
			if row[x] < 128 {
				out[x>>3] |= 0x80 >> (x & 7)
			}
		}
	}
	return p, nil
}

// colorful is true once there's more than a speck of real color.
func colorful(img *image.RGBA) bool {
	n := 0
	for i := 0; i+3 < len(img.Pix); i += 4 {
		r, g, b := img.Pix[i], img.Pix[i+1], img.Pix[i+2]
		if max(r, g, b)-min(r, g, b) > 30 {
			if n++; n > 60 {
				return true
			}
		}
	}
	return false
}
