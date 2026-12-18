# Jarvis's full picture of this PC (src/machine.js runs it at start, once a day, and when asked): every hardware
# component with its make, model and numbers, and the software it runs. Writes one JSON object.
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$gb = { param($b) if ($b) { [math]::Round([double]$b / 1GB, 1) } else { $null } }

$cs = Get-CimInstance Win32_ComputerSystem
$os = Get-CimInstance Win32_OperatingSystem
$bios = Get-CimInstance Win32_BIOS
$board = Get-CimInstance Win32_BaseBoard
$cv = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion'

$memTypes = @{ 20 = 'DDR'; 21 = 'DDR2'; 24 = 'DDR3'; 26 = 'DDR4'; 34 = 'DDR5'; 35 = 'LPDDR5' }
$out = [ordered]@{
  taken = (Get-Date).ToString('o')
  computer = [ordered]@{
    name = $env:COMPUTERNAME; maker = $cs.Manufacturer; model = $cs.Model; user = "$env:USERDOMAIN\$env:USERNAME"
    windows = "$($os.Caption) $($cv.DisplayVersion) (build $($os.BuildNumber).$($cv.UBR))"; architecture = $os.OSArchitecture
    installed = $os.InstallDate.ToString('yyyy-MM-dd'); last_boot = $os.LastBootUpTime.ToString('o')
    uptime_hours = [math]::Round(((Get-Date) - $os.LastBootUpTime).TotalHours, 1)
    timezone = (Get-TimeZone).DisplayName
  }
  motherboard = [ordered]@{ maker = $board.Manufacturer; model = $board.Product; version = $board.Version; serial = $board.SerialNumber
    bios = "$($bios.Manufacturer) $($bios.SMBIOSBIOSVersion)"; bios_date = if ($bios.ReleaseDate) { $bios.ReleaseDate.ToString('yyyy-MM-dd') } else { $null }
    secure_boot = $(try { Confirm-SecureBootUEFI -ErrorAction Stop } catch { $null })
    tpm = $(try { $t = Get-CimInstance -Namespace root\cimv2\security\microsofttpm -ClassName Win32_Tpm -ErrorAction Stop; "version $($t.SpecVersion.Split(',')[0]), enabled $($t.IsEnabled_InitialValue)" } catch { $null }) }
  cpu = @(Get-CimInstance Win32_Processor | ForEach-Object { [ordered]@{ name = $_.Name.Trim(); maker = $_.Manufacturer; cores = $_.NumberOfCores; threads = $_.NumberOfLogicalProcessors
    base_mhz = $_.MaxClockSpeed; l2_kb = $_.L2CacheSize; l3_kb = $_.L3CacheSize; socket = $_.SocketDesignation; virtualization = $_.VirtualizationFirmwareEnabled } })
  memory = [ordered]@{
    total_gb = & $gb $cs.TotalPhysicalMemory
    slots = (Get-CimInstance Win32_PhysicalMemoryArray | Measure-Object MemoryDevices -Sum).Sum
    sticks = @(Get-CimInstance Win32_PhysicalMemory | ForEach-Object { [ordered]@{ slot = "$($_.BankLabel) $($_.DeviceLocator)".Trim(); size_gb = & $gb $_.Capacity; type = $memTypes[[int]$_.SMBIOSMemoryType]
      speed_mts = $_.Speed; running_mts = $_.ConfiguredClockSpeed; maker = $_.Manufacturer; part = "$($_.PartNumber)".Trim(); voltage_mv = $_.ConfiguredVoltage } })
  }
  gpu = @(Get-CimInstance Win32_VideoController | ForEach-Object {
    $vram = $null
    foreach ($k in Get-ChildItem 'HKLM:\SYSTEM\ControlSet001\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}' -ErrorAction SilentlyContinue) {
      $p = Get-ItemProperty $k.PSPath -ErrorAction SilentlyContinue
      if ($p.DriverDesc -eq $_.Name -and $p.'HardwareInformation.qwMemorySize') { $vram = & $gb $p.'HardwareInformation.qwMemorySize' }
    }
    [ordered]@{ name = $_.Name; maker = $_.AdapterCompatibility; vram_gb = $vram; driver = $_.DriverVersion; driver_date = if ($_.DriverDate) { $_.DriverDate.ToString('yyyy-MM-dd') } else { $null }
      resolution = if ($_.CurrentHorizontalResolution) { "$($_.CurrentHorizontalResolution)x$($_.CurrentVerticalResolution) at $($_.CurrentRefreshRate) Hz" } else { $null } } })
  drives = @(Get-PhysicalDisk | Sort-Object DeviceId | ForEach-Object {
    $d = $_
    $rel = $d | Get-StorageReliabilityCounter -ErrorAction SilentlyContinue
    $letters = @(Get-Partition -DiskNumber $d.DeviceId -ErrorAction SilentlyContinue | Where-Object DriveLetter | ForEach-Object { "$($_.DriveLetter):" })
    [ordered]@{ disk = [int]$d.DeviceId; model = $d.FriendlyName; type = "$($d.MediaType)"; bus = "$($d.BusType)"; size_gb = & $gb $d.Size
      health = "$($d.HealthStatus)"; status = "$($d.OperationalStatus)"; serial = "$($d.SerialNumber)".Trim(); firmware = $d.FirmwareVersion; letters = $letters
      temperature_c = $rel.Temperature; wear_percent = $rel.Wear; power_on_hours = $rel.PowerOnHours; read_errors = $rel.ReadErrorsTotal; write_errors = $rel.WriteErrorsTotal }
  })
  volumes = @(Get-Volume | Where-Object { $_.DriveLetter -and $_.Size } | Sort-Object DriveLetter | ForEach-Object { [ordered]@{ letter = "$($_.DriveLetter):"; label = $_.FileSystemLabel
    filesystem = $_.FileSystem; size_gb = & $gb $_.Size; free_gb = & $gb $_.SizeRemaining; used_percent = [math]::Round(100 * (1 - $_.SizeRemaining / $_.Size), 1); health = "$($_.HealthStatus)" } })
  network = @(Get-NetAdapter | Where-Object Status -ne 'Not Present' | Sort-Object Status, Name | ForEach-Object {
    $ip = Get-NetIPAddress -InterfaceIndex $_.ifIndex -ErrorAction SilentlyContinue
    [ordered]@{ name = $_.Name; card = $_.InterfaceDescription; status = "$($_.Status)"; speed = $_.LinkSpeed; mac = $_.MacAddress
      ipv4 = @($ip | Where-Object AddressFamily -eq 'IPv4' | ForEach-Object { "$($_.IPAddress)/$($_.PrefixLength)" }); ipv6 = @($ip | Where-Object { $_.AddressFamily -eq 'IPv6' -and $_.IPAddress -notlike 'fe80*' } | ForEach-Object IPAddress)
      driver = $_.DriverVersion } })
  wifi = $(try { $w = netsh wlan show interfaces; if ($w -match 'State\s+:\s+connected') { [ordered]@{ ssid = (($w | Select-String '^\s+SSID\s+:') -replace '.*:\s*', '' | Select-Object -First 1); signal = (($w | Select-String 'Signal') -replace '.*:\s*', '' | Select-Object -First 1); radio = (($w | Select-String 'Radio type') -replace '.*:\s*', '' | Select-Object -First 1) } } else { $null } } catch { $null })
  dns = @(Get-DnsClientServerAddress -AddressFamily IPv4 | Where-Object ServerAddresses | ForEach-Object { "$($_.InterfaceAlias): $($_.ServerAddresses -join ', ')" })
  gateway = (Get-NetRoute -DestinationPrefix '0.0.0.0/0' | Sort-Object RouteMetric | Select-Object -First 1).NextHop
  monitors = @(Get-CimInstance -Namespace root\wmi -ClassName WmiMonitorID | ForEach-Object { $n = -join ($_.UserFriendlyName | Where-Object { $_ } | ForEach-Object { [char]$_ }); $m = -join ($_.ManufacturerName | Where-Object { $_ } | ForEach-Object { [char]$_ }); [ordered]@{ name = $n; maker = $m; year = if ($_.YearOfManufacture -le (Get-Date).Year) { $_.YearOfManufacture } else { $null } } })
  audio = @(Get-CimInstance Win32_SoundDevice | Where-Object Status -eq 'OK' | ForEach-Object Name)
  usb = @(Get-PnpDevice -PresentOnly -ErrorAction SilentlyContinue | Where-Object { $_.InstanceId -like 'USB\*' -and $_.Class -notin 'USB', 'HIDClass' -and $_.FriendlyName } | Sort-Object Class, FriendlyName | ForEach-Object { "$($_.Class): $($_.FriendlyName)" } | Select-Object -Unique)
  power = [ordered]@{ plan = $(try { ((powercfg /getactivescheme) -replace '.*\((.*)\).*', '$1') } catch { $null }); battery = @(Get-CimInstance Win32_Battery | ForEach-Object { "$($_.Name) $($_.EstimatedChargeRemaining)%" }) }
}
$out | ConvertTo-Json -Depth 6 -Compress
