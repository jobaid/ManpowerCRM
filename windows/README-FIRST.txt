MANPOWER CRM - QUICK START (Windows 10 / 11)
=============================================

1. START THE CRM
   - Double-click "Manpower CRM" on the Desktop, or open the Start menu
     and click "Manpower CRM".
   - A black window opens and your browser shows the CRM.
   - KEEP THE BLACK WINDOW OPEN while using the CRM (you can minimise it).
     Closing it stops the CRM.
   - If the CRM is already running, just open  http://localhost:8080

2. LOG IN
   - Use the administrator email and password you chose during installation.
   - Settings > Agency profile: add your logo, name, address, phone, email.
   - Settings > My account: change your email or password at any time.

3. OTHER OFFICE PCs
   - On this PC, find its address: Start > Settings > Network & internet >
     (your connection) > Properties > "IPv4 address", e.g. 192.168.1.20
   - On other PCs open:  http://192.168.1.20:8080
     (use the web port you chose during installation instead of 8080)
   - If they cannot connect, set this PC's network to "Private":
     Settings > Network & internet > (your connection) > Private network.
   - Ask your IT person to give this PC a fixed IP address.

4. BACKUP  (do this every day or week!)
   - Start menu > "Back up Manpower CRM". A new folder appears in
     C:\ManpowerCRM\backups. Copy it to a USB drive or Google Drive / OneDrive.

5. RESTORE A BACKUP
   - Close the Manpower CRM window.
   - Drag a folder from "backups" onto "Restore.bat", type YES, press Enter.

6. UPDATE TO A NEW VERSION
   - Download the newest ManpowerCRM-Setup.exe and run it.
     All data and backups are kept. Leave the account fields empty to keep
     your current login.

7. UNINSTALL
   - Start menu > "Uninstall Manpower CRM". It asks whether to keep your data.

TROUBLESHOOTING
   - "port 8080 is already in use": the CRM is already running; open
     http://localhost:8080 in your browser.
   - The window shows an error at start: read the message; database details
     are in C:\ManpowerCRM\data\postgres.log. Send that file to your developer.
   - Data lives in C:\ManpowerCRM\data  - never delete this folder.
