# Retrieval eval: bm25, k=8

**recall@8 15/18 (83%) · MRR 0.38 · stale exposure 0/18 queries**


| Case | Query | Governing chunk | Rank | Stale versions retrieved |
|---|---|---|---|---|
| open-orders | what active orders do I have? | GUIDE-500 "2.1 An open order is any ord" | 1 | — |
| not-arrived | Which of my orders haven't arrived yet? | GUIDE-500 "2.1 An open order is any ord" | ❌ miss | — |
| where-shoes | Where are my running shoes? | SOP-300 "3.1 Share the carrier" | ❌ miss | — |
| where-daypack | Where's my daypack? | SOP-300 "3.1 Share the carrier" | ❌ miss | — |
| late-package | My package is late and tracking hasn't moved | SOP-300 "3.4 Late package" | 1 | — |
| delivered-missing | It says delivered but I never got it | SOP-300 "3.5 Delivered but not receiv" | 5 | — |
| cancel-jacket | I want to cancel my rain jacket order | SOP-400 "## 3. Eligibility" | 7 | — |
| cancel-packed | Please cancel SO-240270, it's packed | SOP-400 "| PACKED |" | 3 | — |
| refund-timing | When will the charge disappear after I cancel? | SOP-400 "4.5 Refund timing" | 2 | — |
| ship-to-change | Can you send my order to a different address? | SOP-410 "5.2 Ask whether the new addr" | 5 | — |
| po-box | Can my order ship to my PO Box? | SOP-110 "4.4 PO Boxes" | 2 | — |
| quantity | Make it 2 daypacks instead of 1 | SOP-410 "4.4 Quantities" | 3 | — |
| swap-size | Can I swap the jacket for a different size? | SOP-410 "Item swaps" | 1 | — |
| moved | I moved, please update my address | SOP-100 "5.2 Collect street address" | 8 | — |
| needs-unit | It says my building needs an apartment number | SOP-110 "NEEDS_UNIT" | 1 | — |
| shipping-cost | How much does shipping cost? | GUIDE-500 "Standard (Ground): free on o" | 8 | — |
| gold-cancel-packed | I'm a Gold member, can I still cancel my order? It's packed but hasn't shipped. | SOP-400 "4.6 Gold members may cancel" | 5 | — |
| packed-what-now | My order says packed. What can I still do? | GUIDE-500 "Gold members: cancel" | 4 | — |
