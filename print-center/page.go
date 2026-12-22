package main

import (
	"bytes"
	"errors"
	"image"
	"image/color"
	"image/draw"
	"image/png"
)

// Page is a whole 8.5 x 11 sheet as one bit per dot (1 = black), rows padded to 4 bytes: the shape
// Windows' printing calls take directly, and a small spool file.
type Page struct {
	W, H, Stride int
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
	g := image.NewGray(image.Rect(0, 0, c.Width, c.Height))
	draw.Draw(g, g.Rect, image.NewUniform(color.White), image.Point{}, draw.Src)
	draw.Draw(g, g.Rect, img, img.Bounds().Min, draw.Over)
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
