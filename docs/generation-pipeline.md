# From a new painting to the frame

The studio keeps the source photograph, the corrected reference, the character portraits and each generated candidate connected to the same painting revision. Open [Characters](http://127.0.0.1:4177/personas) to see which details can travel between paintings.

| Stage | What the studio or operator does | Result |
| --- | --- | --- |
| Intake | Register the painting and revision, preserve the original bytes, correct the perspective, then inspect the result for glare and cropping. | A private, hash-verified painting reference. [Intake procedure](pilot-intake.md) |
| Identify the cast | Inspect the painting. Give each recurring figure a painting-local ID and record a crop around the actual painted detail. Preserve ambiguous figures as source-only. | A private reference gallery with visible portraits, origin and permitted reuse. [Portrait recipes](persona-references.md) |
| Plan the batch | Pick a few useful season, light and weather combinations. Specify what should visibly change. Place deliberate Easter eggs with a source portrait and a cue for scale and location. For a story, plan its moments in order. | One immutable brief per scene; the same batch can be resumed. [Brief commands](generation/briefs.md) · [Prague coverage plan](generation/prague-coverage.json) |
| Render and import | Give the image generator the corrected painting and selected visual references. For a retry, compare with the previously reviewed frame and approved siblings. Save the provider's response privately and identify which intended characters and hidden details actually appeared. | A pending candidate with its master, source revision, model, brief checksum and editorial intent. [Return an image](preparation.md#import-an-image-returned-for-a-scene-brief) |
| Present for review | See the original and returned picture together with the title, intent, season, time, weather, characters and hidden detail. Open a story to see its frames in order. | A private whole-story note and separate decisions and notes for each picture. [Studio guide](../admin/README.md) |
| Revise or publish | A rejected frame can get a replacement in the same position. Feedback about the whole sequence can be used to draft a new story ID. The existing sequence stays available for comparison. Prepare a new frame library after selecting eligible artwork. | Explicit review decisions, recoverable old versions and a separate publication step. [Recovery](../admin/recovery.md) |

## Current pilot

Seven portraits are available from four original paintings. Maris, Lime and Amber have references suitable for a proposed cameo. The dealer and blue-sleeved player appear only in part, Fern is provisional, and Vale's source has glare. Their portraits remain available for their own paintings.

The prepared batches contain eleven Prague scenes and three follow-ups. One follow-up puts Amber on a face-down card. Another retries the opening Mermaid frame with the approved second and third frames as visual references. Weather-specific scenes are art direction until rendered and reviewed. The climate analysis records how often the conditions occurred and how season and time affect the choice. [Weather analysis](prague-weather.md)

The generator is operator-driven. Each brief can be rendered independently and returned through the same import command. Provider dispatch, concurrency and automatic retries for provider failures remain future work. Curator feedback is translated into visual direction before sending a prompt to the image provider.
