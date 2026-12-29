---
id: 102
type: "news"
title: "DC Surge Protection Devices (SPD): Type 1 vs Type 2 Selection for PV Systems"
date: "2026-12-16 01:11:16"
image: "/Uploads/images/2026/dc-surge-protection-devices-spd-type.jpg"
summary: "Type 1 DC SPDs divert direct lightning currents using 10/350 µs waveforms, whereas Type 2 SPDs clamp indirect induced surges on 8/20 µs profiles. Proper selection depends on external lightning protection and separation distance."
seoTitle: "DC Surge Protection Devices (SPD): Type 1 vs Type 2 Selection for PV Systems - Homesun: China Solar Panels Supplier"
description: "Compare Type 1 and Type 2 DC Surge Protection Devices (SPD) for commercial and utility solar PV arrays. Learn IEC 61643-31 sizing rules, voltage protection levels, and high-wattage module coordination."
keywords: "DC Surge Protection Devices (SPD) Type 1 vs Type 2"
---

For commercial and utility-scale photovoltaic installations operating at 1,000 V DC or 1,500 V DC, selecting between a Type 1 and a Type 2 DC Surge Protection Device (SPD) depends on whether the site features an external Lightning Protection System (LPS) and whether physical separation distances are maintained. A Type 1 DC SPD is engineered to discharge partial direct lightning currents tested under a high-energy 10/350 µs current waveform, making it mandatory when solar arrays are bonded to lightning rods or air-termination networks without adequate isolation. Conversely, a Type 2 DC SPD protects inverters and high-efficiency [N-type TOPCon](/product-detail-13.html) or HJT solar modules (typically rated at 580 W to 720 W with 22.5% to 23.8% module efficiency) against indirect lightning strikes and grid switching transients tested under an 8/20 µs waveform. Standardizing on IEC 61643-31 certified SPDs with a voltage protection level at least 20% below the inverter and module insulation withstand ratings prevents catastrophic bypass diode failure and maximizes balance-of-system (BOS) uptime.

## Core Technical Differences Between Type 1 and Type 2 DC SPDs

![DC Surge Protection Devices (SPD): Type 1 vs Type 2 Selection for PV Systems](/Uploads/images/2026/dc-surge-protection-devices-spd-type.jpg)

Solar arrays sit exposed on rooftops and open terrain, turning long DC home-run cables into efficient antennas for electromagnetic induction and direct lightning attachment. Under IEC 61643-31 and EN 50539-11 standards, DC SPDs are classified by the specific impulse waveforms they are tested to survive and divert safely to earth.

### Impulse Waveforms and Energy Handling

A Type 1 DC SPD is tested with a 10/350 µs current impulse. This waveform rises to peak current in 10 microseconds and decays to half its peak value over 350 microseconds. Because of this long tail, a 10/350 µs wave carries roughly 15 to 20 times more thermal energy than a standard switching surge of the same peak amperage. Type 1 units commonly utilize heavy-duty spark gap technology or hybrid spark-gap and metal oxide varistor (MOV) architectures to handle impulse discharge currents between 12.5 kA and 25 kA per pole without welding or rupturing.

A Type 2 DC SPD is tested with an 8/20 µs current wave, which reaches peak amperage in 8 microseconds and decays to half-value in 20 microseconds. Designed to clamp induced surges traveling along DC conductors after a nearby cloud-to-ground strike, Type 2 SPDs rely primarily on high-energy MOVs paired with thermal disconnectors. They typically offer nominal discharge currents of 20 kA and maximum discharge ratings up to 40 kA per pole, achieving a lower residual clamping voltage than pure spark-gap designs.

### Type 1+2 Hybrid Combo Units

Many modern commercial combiner boxes and [string inverters](/category-3.html) integrate Type 1+2 combination SPDs. These dual-rated devices pass both 10/350 µs and 8/20 µs test protocols within a single DIN-rail housing. By combining spark-gap energy diversion with fast-acting MOV voltage clamping, Type 1+2 units eliminate the need to wire separate upstream and downstream protective stages when physical cable lengths between the array and inverter are under 10 meters.

| Technical Parameter | Type 1 DC SPD | Type 2 DC SPD | Type 1+2 Combo DC SPD |
| :--- | :--- | :--- | :--- |
| **Governing Standard** | IEC 61643-31 / EN 50539-11 | IEC 61643-31 / EN 50539-11 | IEC 61643-31 / EN 50539-11 |
| **Test Impulse Waveform** | 10/350 µs (Direct Lightning) | 8/20 µs (Indirect Surge) | 10/350 µs & 8/20 µs |
| **Primary Protection Mechanism** | Heavy-duty spark gap or hybrid MOV | Metal Oxide Varistor (MOV) | Coordinated spark gap + MOV |
| **Typical Discharge Rating** | 12.5 kA – 25 kA (per pole) | 20 kA – 40 kA (per pole) | 12.5 kA (10/350) / 40 kA (8/20) |
| **Voltage Protection Level** | Generally higher (4.0 kV – 4.5 kV at 1500V) | Lower clamping (3.2 kV – 3.8 kV at 1500V) | Balanced (3.5 kV – 4.0 kV at 1500V) |
| **Primary Installation Zone** | LPZ 0A to LPZ 1 boundary | LPZ 0B to LPZ 1 or LPZ 2 | LPZ 0A to LPZ 1 direct entry |

## Evaluating Site Risk: External Lightning Protection and Separation Distance

Choosing between Type 1 and Type 2 protection is not a matter of buying the highest amperage rating available; it is dictated by the structural lightning protection design of the facility.

### Projects Without External Lightning Protection

If a ground-mounted solar farm or commercial warehouse roof has no external air-termination rods or down-conductors, the photovoltaic array operates within Lightning Protection Zone 0B (LPZ 0B) provided a risk assessment under IEC 62305-2 confirms direct strike probability is acceptable. In these installations, Type 2 DC SPDs installed at the inverter DC inputs and combiner boxes provide complete protection against induced electromagnetic surges.

### Projects With External Lightning Protection Systems

When a building or [ground-mount](/news-80.html) perimeter includes an external LPS, engineers must check the separation distance between the lightning down-conductors and the solar array frames or DC cables:

* **Separation Distance Maintained:** If the physical gap meets or exceeds the calculated safety distance (typically 0.5 m to 1.0 m depending on LPS class), lightning current will not flash over onto the PV racking. Type 2 DC SPDs remain sufficient at both the array and inverter ends.
* **Separation Distance Violated or Bonded:** On crowded commercial rooftops where solar racking must be equipotentially bonded directly to the lightning protection mesh, a direct strike injects partial lightning current straight into the PV grounding and DC conductors. In this scenario, Type 1 or Type 1+2 DC SPDs are mandatory at the DC entry point of the building and inside rooftop combiner boxes.

## Coordinating SPDs With Modern High-Wattage Solar Modules

Advancements in wafer engineering have pushed commercial solar modules to higher current densities and tighter voltage tolerances. Deploying large-format 182 mm (M10) and 210 mm (G12) N-type TOPCon and HJT modules alters how engineers calculate Maximum Continuous Operating Voltage and Voltage Protection Level.

| Module Technology & Wafer Format | Power Output Range | Module Efficiency | Temp. Coefficient (Voc) | Mechanical Load (Front / Rear) | SPD Coordination Impact |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **PERC Monofacial (182 mm M10)** | 540 W – 555 W | 21.0% – 21.5% | -0.27% / °C | 5,400 Pa / 2,400 Pa | Standard 1,000 V / 1,500 V string sizing; moderate cold-weather voltage rise |
| **N-Type TOPCon Bifacial (182 mm)** | 575 W – 600 W | 22.3% – 23.2% | -0.25% / °C | 5,400 Pa / 2,400 Pa | Higher short-circuit current requires low-impedance SPD earth bonding |
| **N-Type TOPCon Bifacial (210 mm G12)** | 690 W – 720 W | 22.5% – 23.3% | -0.25% / °C | 5,400 Pa / 2,400 Pa | High string power density makes bypass diodes sensitive to residual clamping peaks |
| **HJT Bifacial (210 mm G12)** | 700 W – 730 W | 23.0% – 23.8% | -0.22% / °C | 5,400 Pa / 2,400 Pa | Flatter temperature curve allows longer strings; strict cold-weather Voc margin needed |

### Cold-Weather Open-Circuit Voltage Margins

Solar modules exhibit a negative temperature coefficient of open-circuit voltage. When ambient temperatures drop to -20°C or -30°C on a clear morning, string open-circuit voltage climbs substantially above its Standard Test Conditions (STC) rating. The Maximum Continuous Operating Voltage of the selected DC SPD must always exceed the worst-case cold-temperature string voltage by at least 10%. Selecting a 1,000 V DC SPD on a 1,000 V string that peaks at 1,040 V in winter causes continuous leakage current through the MOVs, leading to premature thermal degradation and nuisance tripping.

### Protecting Sensitive Bypass Diodes and Inverter IGBTs

Modern 210 mm G12 bifacial modules carry operating currents exceeding 17 A to 18 A per string. While their junction boxes utilize heavy-duty Schottky bypass diodes, a transient voltage spike exceeding the diode reverse breakdown rating will short-circuit the diode permanently. Similarly, 1,500 V string inverters rely on silicon carbide MOSFETs and IGBTs with impulse withstand ratings typically capped around 6.0 kV. Because long DC cables experience wave reflection—which can double the residual voltage arriving at the inverter terminals—the SPD voltage protection level should be selected at least 20% to 25% below the impulse withstand rating of the weakest component in the circuit.

## Cable Length Rules and Y-Circuit Topology

Even the highest-rated Type 1 or Type 2 SPD fails to protect equipment if installed with excessive lead lengths or improper grounding topology.

### The 10-Meter Cable Rule

When the DC cable run between the rooftop or ground-mount combiner box and the central or string inverter exceeds 10 meters, electromagnetic induction along the parallel positive and negative conductors can generate secondary surges, while traveling wave reflections amplify residual voltage peaks. In systems where DC runs exceed 10 meters, engineers must install coordinated SPDs at both ends: a Type 1 or Type 1+2 unit near the array entry and a Type 2 unit directly at the inverter DC terminals.

### Fault-Resistant Y-Circuit Configuration

Floating (ungrounded) PV systems require a three-varistor or spark-gap Y-circuit configuration (positive-to-earth, negative-to-earth, and positive-to-negative). In a Y-circuit, two protective elements always sit in series between the live conductors and ground. If a single MOV degrades or fails due to age or an extreme overvoltage event, the second series element maintains system insulation, preventing a direct DC ground fault and avoiding arc-flash hazards inside the combiner box.

### Lead Length and Grounding Conductor Sizing

Inductance in connecting wires adds directly to the clamping voltage seen by the inverter. Every meter of unbundled connecting lead adds roughly 1,000 V during a fast-rising lightning transient. Keep the total loop length of the connecting leads from the DC busbar through the SPD to the main earthing terminal under 0.5 meters. For cross-sectional area, IEC 61643-32 specifies a minimum copper earth bonding conductor of 16 mm² for Type 1 DC SPDs and 6 mm² for Type 2 DC SPDs to carry fault and surge currents without overheating.

## Balance-of-System (BOS) and Hybrid Storage Coordination

Commercial PV plants increasingly pair DC-coupled battery energy storage systems (BESS) alongside high-wattage solar arrays. Protecting the shared DC bus requires attention to both PV string behavior and battery chemistry limits.

| BOS / Storage Subsystem | Typical Operating Voltage | Cycle Life / Endurance Spec | Key Surge Vulnerability | Recommended SPD Placement |
| :--- | :--- | :--- | :--- | :--- |
| **1,500 V String Inverter DC Input** | 1,000 V – 1,500 V DC | 20 – 25 years design life | DC-link capacitor & IGBT gate breakdown | Type 2 (or Type 1+2) at inverter DC box |
| **DC Combiner Box (16–24 Strings)** | 1,000 V – 1,500 V DC | IP65 / IP66 outdoor enclosure | Direct roof/field induction & backfeed | Type 1+2 if LPS bonded; Type 2 otherwise |
| **LFP (LiFePO4) Battery Rack Bus** | 700 V – 1,500 V DC | 6,000 – 8,000 cycles (80% DoD) | BMS MOSFET damage & contactor welding | High-SCCR Type 2 DC SPD at rack combiner |
| **Hybrid PCS Bidirectional DC Port** | 600 V – 1,000 V DC | 15 – 20 years design life | Switching transients during grid islanding | Type 2 DC SPD on both PV and battery ports |

When integrating Lithium Iron Phosphate (LiFePO4) battery racks rated for 6,000 to 8,000 cycles onto a shared DC bus, ensure the DC SPD features a Short-Circuit Current Rating (SCCR) higher than the available prospective fault current of the battery bank. Unlike PV strings, which are current-limited sources, an LFP battery rack can deliver tens of kiloamperes during a short circuit. Always select a DC SPD with an integrated internal disconnector tested to interrupt high DC fault currents without requiring oversized external backup fuses, maintaining clean, reliable protection across the entire lifecycle of the solar asset.
