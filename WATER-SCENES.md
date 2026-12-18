# Jarvis's scenes: outline

From the call on 2026-12-17 (Travis, SyberShot and the room, looking at the water view):

- "We do need some wildlife in there. Maybe some cranes... flocks of birds flying in the distance... white doves."
- SyberShot: "a little turtle hop out or a little frog or fish", "a couple of dolphins jumping in the back."
- "We could have it be a watering hole. Different animals come up to it."
- "Let's do a desert scene. Let's do a winter scene. Winter forest, winter mountains, trees with snow."
- "Maybe we'll cycle through them... being able to change it." SyberShot: "a little arrow... or just use the keyboard shortcut."
- Then: "Let's do a lot of them... add some wildlife... a lot more detail on the textures and everything for all of it.
  The water looks great. The sky needs a little more detail, especially at night. I want to see real stars...
  It's got to be very detailed. People are going to be staring at this like a background."

The water view stays what it is now: every screen hidden, one view, the surface ripples and changes colour when Jarvis
talks (rings out in the middle) or hears someone (rings up close). Every new scene keeps that. Each one has its own
water to ripple: a pond, an oasis, a lagoon, a lake with open water by the ice.

---

## 1. What every scene gets

### 1.1 The night sky: real stars
The stars are random dots right now (`stars()` in water.js). They get replaced by the real sky:

- **The real star catalogue.** The Yale Bright Star Catalogue (public domain): every star you can see with the naked
  eye, about 9,100 of them down to magnitude 6.5. Each one sits at its real place, so the constellations are right:
  Orion, the Dippers, Cassiopeia, the Pleiades. Hipparcos (about 118,000 stars, free) adds the faint dust of stars
  for the darkest scenes.
- **Placed for this moment.** Your latitude (Gardendale, 33.7° N), today's date and the clock give the sidereal time. The
  sky turns all night the way it really does: stars rise in the east and wheel around Polaris.
- **Real colours and brightness.** Each star's colour comes from its measured temperature (B–V index): Betelgeuse
  orange, Rigel blue-white, Sirius white. Brightness comes from its magnitude. Bright stars get a soft glow and a slight
  diffraction cross. Faint ones are single points.
- **Twinkling, done the real way.** Stars low on the horizon flicker hard and shift colour. Stars overhead barely move.
  Near the horizon they fade and redden through more air (atmospheric extinction).
- **The planets where they are tonight.** Venus, Jupiter, Mars and Saturn come from orbital elements. They don't
  twinkle, and Venus is bright enough to throw its own glitter line on the water.
- **The Milky Way from a real photograph.** A NASA all-sky map (public domain), with its dust lanes and the bright
  core in Sagittarius. It's placed with the stars, so it rises and sets on its real schedule. It's darkest and
  clearest in the desert and the mountains.
- **The faint lights.** Airglow (the faint green-brown band at the horizon on dark nights) and zodiacal light (the
  cone after dusk and before dawn).
- **Shooting stars on the real meteor calendar.** A few an hour on an ordinary night. On the nights of the real
  showers (Quadrantids, Perseids, Geminids, Ursids and the rest), they come from the right part of the sky. The bright
  ones leave a short trail.
- **The moon up close.** NASA's Moon map (LRO, public domain): maria, craters and the bright rays of Tycho, lit by the
  real phase. The dark part shows faint earthshine. The halo around the moon shows on hazy nights.
- **Everything reflects.** Stars, planets, the Milky Way and meteors all show in the water, broken up by the waves. On
  still water (the pond, the oasis, the frozen-lake scene) the sky shows almost as a mirror.

### 1.2 The sky by day
- **Clouds in 3D.** The two flat cloud layers become volumetric clouds with depth, lit through. Clouds have silver
  edges with the sun behind them, sunset reds on their undersides, and shadows (crepuscular rays) cast down through
  the air.
- **Cloud kinds by scene and weather.** Fair-weather cumulus, high cirrus streaks, mackerel sky, towering
  thunderheads on the horizon, and fog banks that roll in at dawn.
- **More in the sunset.** The Belt of Venus (the pink band opposite the sunset) and the blue Earth shadow rising under
  it. The green flash on a clear sea horizon. The sun flattened and reddened as it touches the horizon.

### 1.3 Textures: everything up close
Today the stone is all procedural noise. It gets real surface material sets: free CC0 scans from Poly Haven and
ambientCG, kept in `gui/scenes/textures/` (nothing loaded from the internet while it runs). Each set has a colour map,
a normal map, a roughness map and an ambient-occlusion map, at 4K for anything close.

- **Two layers on every surface.** A large-scale layer, so nothing repeats in a tile pattern across a hillside. A
  close-up detail layer, so the column and the ground stay sharp right up to the edge of the screen.
- **Weathering where it really happens.** Stone darkens and turns wet near the water line, with algae and salt
  crust. Moss and lichen grow on the side that faces away from the sun. Dust collects in cracks, and snow collects on
  ledges.
- **Materials that catch the light.** Snow glints in sparkles as the light moves. Wet sand shines. Ice has depth and
  trapped bubbles. Tree bark and leaves let the low sun through (translucency).
- **The column itself.** Real veined marble with polish worn off at hand height, chips on the flutes, and a carved
  capital.

### 1.4 Wildlife: how it works in all of them
- **Real animated animals.** 3D models with skeletons and walk, run, fly, drink, swim and idle animations. Sources:
  Quaternius' animal packs (CC0), plus Poly Pizza and Sketchfab CC0/CC-BY models where more detail is needed for
  close animals. Distant birds are drawn as many small flapping shapes at once, so a whole flock costs almost nothing.
- **Flocks fly like flocks.** Boids rules (keep apart, line up, stay together) give murmurations that twist, V
  formations for cranes and geese, and loose scatter for gulls.
- **On their real clock.** The scene follows your day. Birds are busy at dawn and dusk. Cranes and geese pass in
  morning and evening flights. Bats come out after sunset, owls and foxes at night. Daytime animals are gone after
  dark, so the scenes are different at 3 PM, 7 PM and 2 AM.
- **Common and rare.** Common animals come and go every few minutes, rare ones every half hour or so: the dolphin pod,
  the elephant herd, the wolf on the ridge. Leave the view up all evening and you keep seeing something new.
- **In the water too.** Anything that touches the water makes its own small rings and splashes in the same water
  simulation: a fish jumping, a duck landing, an elephant wading. Jarvis's rings stay the big ones in the middle.
- **Built for the screen.** The sky and water stay in the WebGL shaders as they are. A mesh pass (three.js, sharing
  the same canvas and depth) is added for animals, trees, rocks and grass, so the water reflects them and the fog
  covers them.

### 1.5 Changing scenes
- An arrow at each side appears when the mouse moves (the same way the Back button shows now) and fades away again.
- Keyboard: ← / → for the previous or next scene, 1–9 to jump to one, Esc to go back to the screens as now.
- The change is a slow crossfade. Each scene keeps its own time of day (always your clock), so the fade is between two
  places at the same moment.
- Cycle mode (toggle in Settings / Look): moves to the next scene every N minutes, with N set there.
- Last scene used is remembered, the way the water view is remembered now.

---

## 2. The scenes

Each has its own place on Earth, which sets the latitude for its stars and sun path. The clock stays yours.

### Scene 1: The Terrace (now)
The one you like: marble column, stone terrace, open sea, headlands.
- **Wildlife:** gulls wheeling and riding the wind over the water. White doves that land on the terrace rail and the
  column's capital, and take off again. Cranes crossing in a V at dawn and dusk. A distant flock that turns like a
  murmuration at sunset. Pelicans gliding low over the swell. Flying fish skipping. A sea turtle surfacing for air
  and going under again. Every so often, a pod of dolphins jumping out past the middle, now and then a whale spout far
  out. At night, a lone gull asleep on the rail.
- **Detail:** the new marble (1.3), wet dark stone where spray reaches, salt crust, and a few tide-pool rocks below the
  terrace.

### Scene 2: The Watering Hole (African savanna, Kenya, 1° S)
Raised viewpoint over a muddy, rippling waterhole, open grass plain, flat-topped acacias, a kopje of boulders,
Kilimanjaro's snowcap far off.
- **Wildlife on a real day's rhythm:** zebras and wildebeest in the morning. Elephants at midday: a herd walks in,
  drinks, sprays, wades. Giraffes splaying their legs to drink. Impala and gazelles, warthogs, baboons, a crocodile's
  eyes and ridge breaking the water now and then. Lions coming to drink at dusk. Hyenas and eye-shine at night.
  Weaver birds, egrets riding on buffalo, vultures circling high.
- **Detail:** cracked mud at the edges with hoof prints, red dust kicked up and caught in low sun, tall dry grass moving
  in waves, heat shimmer at midday. Southern stars overhead: the Southern Cross and the Magellanic Clouds.

### Scene 3: The Desert Oasis (Sahara, Erg Chebbi, Morocco, 31° N)
A small spring-fed pool with date palms in the foreground, a sea of tall dunes behind it.
- **Wildlife:** a camel caravan in silhouette along a dune ridge at sunset. Desert sparrows and doves at the pool.
  Fennec foxes at night, with their big ears. A horned viper's tracks, scarab beetles, a hawk hunting the dune slope.
  Bats over the pool at dusk.
- **Detail:** dune ripples at two sizes, sand blown off the crests in the wind, wind-scoured rock, dune shadows that
  lengthen across the whole field at sunset, heat shimmer. This is the scene where the Milky Way is at its best: no
  haze, the full star field.

### Scene 4: The Winter Forest (Rocky Mountains, Colorado, 39° N)
A half-frozen mountain lake with open dark water near the shore, deep spruce and pine forest heavy with snow, high
peaks behind.
- **Wildlife:** elk crossing the frozen edge. Mule deer. A red fox mousing (the leap into the snow). A snowshoe hare.
  Ravens. An eagle on a snag. A great horned owl at dusk. Wolves on the far ridge under the moon. A moose wading the
  open water in the rare slot.
- **Detail:** snowfall in big flakes at times, snow sliding off branches, ice with cracks, bubbles and clear black
  patches, frost on everything near, wind lifting snow off the peaks, alpenglow pink on the summits at sunrise and
  sunset. Snow sparkle (1.3).

### Scene 5: The Northern Fjord (Lofoten, Norway, 68° N)
Steep peaks straight out of the sea, red fishing cabins on stilts, snow down to the water.
- **Wildlife:** orcas surfacing and breathing. Sea eagles. Puffins and eider ducks on the water. Reindeer on the shore.
- **Sky:** the real aurora at this latitude: curtains that ripple and fold, green with red tops, reflected in the
  fjord. In midwinter, the real polar night, with only a few hours of blue twilight.

### Scene 6: The Bayou (Alabama, Mobile–Tensaw Delta, 31° N)
Your own backyard state. Still black water under bald cypress with Spanish moss, cypress knees, lily pads.
- **Wildlife:** great blue herons and white egrets stalking the shallows. An alligator drifting with just its eyes up.
  Turtles stacked on a log, sliding off one by one (SyberShot's turtle). Frogs on the pads that jump in. A kingfisher
  diving. Wood ducks. Fireflies blinking over the water on summer evenings. A barred owl at night.
- **Detail:** mist lying on the water at dawn, moss swaying, duckweed that parts and closes around anything moving
  through it, wet cypress bark.

### Scene 7: The Koi Garden (Kyoto, Japan, 35° N)
A garden pond with a stone lantern, an arched wooden bridge, Japanese maples, raked gravel, a small waterfall.
- **Wildlife:** koi gliding under the surface and rising to the rings. Red-crowned cranes standing in the shallows,
  and dancing at times. A grey heron. Dragonflies over the water. Mandarin ducks.
- **Detail:** maple leaves drifting down and floating, moss on the lantern stone, the lantern lit after dark, wet
  stepping stones.

### Scene 8: The Tropical Lagoon (Bora Bora, French Polynesia, 16° S)
Turquoise lagoon over white sand, overwater bungalows far off, a volcanic peak, palms leaning out over the beach.
- **Wildlife:** manta rays and spotted eagle rays gliding over the sand. Blacktip reef sharks in the shallows.
  Frigatebirds high up. Sea turtles. A school of fish flashing silver as it turns.
- **Water:** clear enough to see the bottom, with moving caustic light on the sand, coral heads in darker patches, and
  waves breaking white on the outer reef.

### Scene 9: The Alpine Lake at Dawn (Canadian Rockies, Moraine Lake, 51° N)
Glacier-blue lake, ten jagged peaks, a rock pile in the foreground, larches gone gold.
- **Wildlife:** a loon calling and diving. Trout rising. An osprey hitting the water. Mountain goats on the cliffs. A
  grizzly working along the far shore in the rare slot.
- **Detail:** morning mist lifting off the water, the mirror reflection of the peaks on still mornings, broken by wind
  later.

### Scene 10: The Rainforest Falls (Costa Rica, 10° N)
A pool at the foot of a tall waterfall, spray, giant ferns, vines, and huge trees vanishing upward.
- **Wildlife:** scarlet macaws and toucans crossing, blue morpho butterflies, hummingbirds, a troop of monkeys in the
  canopy, a jaguar coming down to drink at dusk in the rare slot.
- **Detail:** spray drifting and a rainbow in it when the sun is right, wet glistening leaves, light shafts through the
  canopy, rain showers rolling through.

### Scene 11: The Lighthouse Coast (Maine, 44° N)
A rocky headland with a lighthouse, the Atlantic rolling in heavy and breaking on granite.
- **Wildlife:** seals hauled out on the rocks, gannets diving, eider ducks riding the swell, a humpback breaching far
  out in the rare slot.
- **Detail:** the lighthouse beam sweeping through the dark and over the water at night, sea fog rolling in, spray off
  the rocks, weathered shingles, wet granite.

### Scene 12: The Highland Loch (Scotland, 57° N)
A dark peat-water loch, heather hills, a ruined stone castle on a point.
- **Wildlife:** red deer stags on the hillside, a golden eagle, otters fishing along the shore, geese coming in at
  dusk.
- **Detail:** fast-moving low clouds and shafts of light sweeping the hills, heather in bloom, wet moss on the castle
  stone, long northern summer twilight and short winter days.

---

## 3. Order to build in
1. The real night sky (1.1) and the day-sky upgrade (1.2) in the current scene, since they carry into every other
   scene.
2. The textures (1.3) on the Terrace.
3. The wildlife system (1.4), with the Terrace's animals first.
4. Scene switching (1.5).
5. The new scenes, starting with the ones named in the call: the Watering Hole, the Desert, the Winter Forest. Then the
   rest.
